import { clamp, type Note, type Project, type Track } from '../core/model'
import { signature } from './analysis'

const ppq = 960
const text = new TextEncoder()
type Event = { tick: number; order: number; bytes: number[] }
type Scheduled = { start: number; end: number; note: Note }
type Lane = { scheduled: Scheduled[]; active: Scheduled[]; range: number }

function variable(n: number): number[] {
  if (!Number.isSafeInteger(n) || n < 0 || n > 0x0fffffff)
    throw new Error('Временной интервал превышает предел формата MIDI')
  const result = [n & 127]
  while ((n >>>= 7) > 0) result.unshift((n & 127) | 128)
  return result
}
function nameEvent(name: string): Event {
  const bytes = text.encode(name)
  return { tick: 0, order: 0, bytes: [0xff, 0x03, ...variable(bytes.length), ...bytes] }
}

function trackChunk(events: Event[]): Uint8Array {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
  const data: number[] = []
  let last = 0
  for (const event of events) {
    data.push(...variable(event.tick - last), ...event.bytes)
    last = event.tick
  }
  data.push(0, 0xff, 0x2f, 0)
  const result = new Uint8Array(8 + data.length)
  result.set(text.encode('MTrk'))
  new DataView(result.buffer).setUint32(4, data.length)
  result.set(data, 8)
  return result
}

function lanes(track: Track, tick: (seconds: number) => number): Lane[] {
  const lanes: Lane[] = []
  for (const n of [...track.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)) {
    const start = tick(n.start)
    const end = Math.max(start + 1, tick(n.end))
    const bends = n.pitchBends ?? []
    for (const lane of lanes) lane.active = lane.active.filter((e) => e.end > start)
    let lane = lanes.find(
      (l) =>
        !l.active.length ||
        (!bends.length &&
          l.active.every((e) => !e.note.pitchBends?.length && e.note.pitch !== n.pitch)),
    )
    if (!lane) {
      if (lanes.length >= 15)
        throw new Error('Более 15 независимых голосов MIDI. Разделите партии на дорожки.')
      lane = { scheduled: [], active: [], range: 2 }
      lanes.push(lane)
    }
    const event = { start, end, note: n }
    lane.active.push(event)
    lane.scheduled.push(event)
    for (const point of bends)
      lane.range = Math.max(lane.range, Math.ceil(Math.abs(point.semitones)))
  }
  return lanes
}

function channelEvents(
  track: Track,
  lane: Lane,
  channel: number,
  tick: (s: number) => number,
  events: Event[],
) {
  const cc = 0xb0 | channel,
    pb = 0xe0 | channel
  function controller(number: number, value: number) {
    events.push({ tick: 0, order: 1, bytes: [cc, number, value] })
  }
  events.push({ tick: 0, order: 1, bytes: [0xc0 | channel, track.program] })
  controller(7, Math.round(track.volume * 127))
  controller(10, Math.round((track.pan + 1) * 63.5))
  if (lane.scheduled.some((e) => e.note.pitchBends?.length)) {
    // RPN 0 sets pitch-bend sensitivity, then RPN null cancels data entry.
    controller(101, 0)
    controller(100, 0)
    controller(6, lane.range)
    controller(38, 0)
    controller(101, 127)
    controller(100, 127)
  }
  for (const { start, end, note } of lane.scheduled) {
    events.push({ tick: start, order: 5, bytes: [0x90 | channel, note.pitch, note.velocity] })
    events.push({ tick: end, order: 2, bytes: [0x80 | channel, note.pitch, 0] })
    if (note.pitchBends?.length) {
      for (const point of note.pitchBends) {
        const position = clamp(tick(point.time), start, end - 1)
        const value = clamp(8192 + Math.round((8192 * point.semitones) / lane.range), 0, 16383)
        events.push({ tick: position, order: 4, bytes: [pb, value & 127, value >> 7] })
      }
      events.push({ tick: end, order: 3, bytes: [pb, 0, 64] })
    }
  }
}

export function midi(project: Project, type: 0 | 1): Uint8Array<ArrayBuffer> {
  const tempo = Math.round(60_000_000 / project.bpm)
  const tick = (s: number) => Math.round((s * 1_000_000 * ppq) / tempo)
  const conductor: Event[] = [
    nameEvent(project.title),
    { tick: 0, order: 0, bytes: [0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255] },
    { tick: 0, order: 0, bytes: [0xff, 0x58, 4, project.meter, 2, 24, 8] },
  ]
  const key = signature(project.key)
  if (key)
    conductor.push({
      tick: 0,
      order: 0,
      bytes: [0xff, 0x59, 2, key.fifths & 255, Number(key.minor)],
    })
  const parts: Event[][] = [conductor]
  let drumPort = 0
  let port = 0,
    used = 0
  for (const track of project.tracks) {
    if (track.percussion) {
      // GM uses channel 10 for percussion. Do not send a guitar program or
      // pitch bends to the drum kit. In format 0 all kits share the channel.
      const events = type ? [nameEvent(track.name)] : conductor
      if (type) {
        events.push({ tick: 0, order: 0, bytes: [0xff, 0x21, 1, drumPort++] })
        parts.push(events)
      }
      for (const n of track.notes) {
        const start = tick(n.start)
        events.push({ tick: start, order: 5, bytes: [0x99, n.pitch, n.velocity] })
        events.push({ tick: Math.max(start + 1, tick(n.end)), order: 2, bytes: [0x89, n.pitch, 0] })
      }
      continue
    }
    const voices = lanes(track, tick)
    if (used + voices.length > 15) {
      if (!type)
        throw new Error('Для независимых партий требуется больше 15 каналов. Выберите MIDI 1.')
      port++
      used = 0
    }
    const events = type ? [nameEvent(track.name)] : conductor
    if (type) {
      events.push({ tick: 0, order: 0, bytes: [0xff, 0x21, 1, port] })
      parts.push(events)
    }
    for (const lane of voices) {
      // General MIDI channel 10 (index 9) is reserved for drums.
      channelEvents(track, lane, used < 9 ? used : used + 1, tick, events)
      used++
    }
  }
  const chunks = parts.map(trackChunk)
  const result = new Uint8Array(14 + chunks.reduce((sum, c) => sum + c.length, 0))
  result.set(text.encode('MThd'))
  const header = new DataView(result.buffer)
  header.setUint32(4, 6)
  header.setUint16(8, type)
  header.setUint16(10, chunks.length)
  header.setUint16(12, ppq)
  let offset = 14
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}
