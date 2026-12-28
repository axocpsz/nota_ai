import { clamp, note, snap, type Note, type Guitar } from '../core/model'

export const ROW = 21
export const RULER = 31
export const KEYS = 62
export const ROWS = 128
export const VELOCITY = 76
export const pitchY = (pitch: number) => (127 - pitch) * ROW
export const yPitch = (y: number) => clamp(127 - Math.floor(y / ROW), 0, 127)
export const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12)
export const isInScale = (pitch: number, key: string) => {
  const root = key.match(/^([A-G])([#♯b♭]?)/)
  if (!root) return false
  const offset =
    [0, 2, 4, 5, 7, 9, 11]['CDEFGAB'.indexOf(root[1])] +
    (/[#♯]/.test(root[2]) ? 1 : /[b♭]/.test(root[2]) ? -1 : 0)
  const minor = /(?:m$|min|мин)/i.test(key)
  return (minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).includes(
    (pitch + 12 - offset) % 12,
  )
}

export function stringPitch(guitar: Guitar, string: number, fret: number) {
  return guitar.tuning[guitar.tuning.length - string] + guitar.capo + fret
}

// Balanced interval tree. No per-frame sorting or scanning of earlier notes on long takes.
export function indexNotes(notes: readonly Note[]) {
  const sorted = notes.slice().sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const latest = new Float64Array(sorted.length)
  function build(from: number, to: number): number {
    if (from >= to) return 0
    const mid = (from + to) >>> 1
    return (latest[mid] = Math.max(sorted[mid].end, build(from, mid), build(mid + 1, to)))
  }
  build(0, sorted.length)
  return (start: number, end: number) => {
    const hits: Note[] = []
    function find(from: number, to: number) {
      if (from >= to) return
      const mid = (from + to) >>> 1,
        n = sorted[mid]
      if (latest[mid] <= start || sorted[from].start >= end) return
      find(from, mid)
      if (n.end > start && n.start < end) hits.push(n)
      if (n.start < end) find(mid + 1, to)
    }
    find(0, sorted.length)
    return hits
  }
}

export function editSelection(
  notes: Note[],
  ids: Set<string>,
  source: Note,
  kind: 'move' | 'resize' | 'velocity',
  deltaTime: number,
  deltaPitch: number,
  deltaVelocity: number,
  step: number,
) {
  const selection = notes.filter((n) => ids.has(n.id))
  let dt = 0,
    dp = 0
  if (kind === 'move') {
    dt = snap(source.start + deltaTime, step) - source.start
    dp = deltaPitch
    for (const n of selection) {
      dt = Math.max(dt, -n.start)
      dp = clamp(dp, -n.pitch, 127 - n.pitch)
    }
  } else if (kind === 'resize') {
    dt = snap(source.end + deltaTime, step) - source.end
    for (const n of selection) dt = Math.max(dt, Math.max(0.01, step / 4) - n.duration)
  }
  return notes.map((n) => {
    if (!ids.has(n.id)) return n
    if (kind === 'velocity') return note({ ...n, velocity: n.velocity + deltaVelocity }, n.trackId)
    const shift = kind === 'move' ? dt : 0
    const end = n.end + dt
    return note(
      {
        ...n,
        start: n.start + shift,
        end,
        pitch: n.pitch + dp,
        ...(dp ? { pinned: false, string: undefined, fret: undefined } : {}),
        pitchBends: n.pitchBends
          ?.map((b) => ({ ...b, time: b.time + shift }))
          .filter((b) => b.time < end),
      },
      n.trackId,
    )
  })
}

export function fretEdges(frets: number) {
  const total = 1 - 2 ** (-frets / 12) || 1
  return Array.from({ length: frets + 1 }, (_, i) => (1 - 2 ** (-i / 12)) / total)
}
export function rulerTicks(
  start: number,
  end: number,
  zoom: number,
  bpm: number,
  meter: number,
  grid: number,
) {
  const beat = 60 / bpm
  const bar = beat * meter
  const gridDiv = grid > 0 && grid < beat ? Math.max(1, Math.round(beat / grid)) : 1
  const subdivisions = (beat * zoom) / gridDiv < 8 ? 1 : gridDiv
  const stride = Math.max(1, Math.ceil(36 / (bar * zoom)))
  const ticks = []
  const first = Math.max(0, Math.floor(start / bar))
  for (let i = first; i * bar <= end; i++) {
    for (let j = 0; j < meter * subdivisions; j++) {
      if (j > 0 && (bar * zoom < 30 || beat * zoom < 6)) break
      const seconds = bar * i + (j * beat) / subdivisions
      if (seconds > end) break
      if (seconds < start) continue
      ticks.push({
        seconds,
        bar: i + 1,
        major: j === 0,
        show: j === 0 && i % stride === 0,
        beat: j % subdivisions === 0,
      })
    }
  }
  return ticks
}
