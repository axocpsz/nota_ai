import { clickQuarters, clamp, type Note, type Project, type Track } from '../core/model'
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

// MIDI receivers hold controller values between messages, unlike Web Audio's
// linear ramps. Keep the requested knots for normal curves and add samples at
// ~15 ms intervals. Limit both source knots and generated points on long notes.
function wheelEvents(
  { start, end, note }: Scheduled,
  range: number,
  tick: (s: number) => number,
  status: number,
  events: Event[],
) {
  const points = note.pitchBends
  if (!points?.length) return
  const limit = 2048
  const stride = Math.max(1, Math.ceil((points.length - 1) / (limit - 1)))
  const spacing = Math.max(tick(0.015), Math.ceil((end - start) / limit))
  const wheel = new Map<number, number>()
  let previous = start
  let value = 8192
  for (let i = 0; i < points.length; i++) {
    if (i % stride && i !== points.length - 1) continue
    const point = points[i]
    const position = clamp(tick(point.time), start, end - 1)
    const target = clamp(8192 + Math.round((8192 * point.semitones) / range), 0, 16383)
    if (target !== value) {
      for (let t = previous + spacing; t < position; t += spacing)
        wheel.set(
          t,
          Math.round(value + ((target - value) * (t - previous)) / (position - previous)),
        )
      wheel.set(position, target)
    }
    value = target
    previous = position
  }
  let last = 8192
  for (const [position, v] of wheel) {
    if (v === last) continue
    events.push({ tick: position, order: 4, bytes: [status, v & 127, v >> 7] })
    last = v
  }
  if (last !== 8192) events.push({ tick: end, order: 3, bytes: [status, 0, 64] })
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
  for (const item of lane.scheduled) {
    const { start, end, note } = item
    events.push({ tick: start, order: 5, bytes: [0x90 | channel, note.pitch, note.velocity] })
    events.push({ tick: end, order: 2, bytes: [0x80 | channel, note.pitch, 0] })
    wheelEvents(item, lane.range, tick, pb, events)
  }
}

export function midi(project: Project, type: 0 | 1): Uint8Array<ArrayBuffer> {
  const tempo = Math.round(60_000_000 / project.bpm)
  const tick = (s: number) => Math.round((s * 1_000_000 * ppq) / tempo)
  const conductor: Event[] = [
    nameEvent(project.title),
    { tick: 0, order: 0, bytes: [0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255] },
    {
      tick: 0,
      order: 0,
      bytes: [
        0xff,
        0x58,
        4,
        project.meter,
        project.beatType === 8 ? 3 : 2,
        24 * clickQuarters(project),
        8,
      ],
    },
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
