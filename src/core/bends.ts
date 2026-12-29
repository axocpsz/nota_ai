import type { Detection } from './model'

type Curve = Pick<Detection, 'start' | 'pitchBends'>
type Points = NonNullable<Detection['pitchBends']>

// All times are absolute project seconds. A missing first sample means a linear
// ramp from the unbent pitch. The final sample is held until the note ends.
export function bendAtTime(note: Curve, time: number): number {
  const points = note.pitchBends
  if (!points?.length || time < note.start) return 0
  let lo = 0
  let hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (points[mid].time <= time) lo = mid + 1
    else hi = mid
  }
  const prev = points[lo - 1]
  const next = points[lo]
  if (!next) return prev.semitones
  const from = prev?.time ?? note.start
  const value = prev?.semitones ?? 0
  return value + (next.semitones - value) * ((time - from) / (next.time - from))
}

// Imported projects may contain unordered or repeated timestamps. Keep the
// last value at a timestamp, without modifying an undo snapshot or raw input.
function ordered(points: Points) {
  if (points.every((p, i) => !i || points[i - 1].time < p.time)) return points
  return [...points]
    .sort((a, b) => a.time - b.time)
    .filter((p, i, sorted) => p.time !== sorted[i + 1]?.time)
}

export function clipBends(note: Curve, start: number, end: number): Curve['pitchBends'] {
  if (!note.pitchBends?.length) return note.pitchBends
  const points = ordered(note.pitchBends)
  const curve = { start: note.start, pitchBends: points }
  const result = points.filter((p) => p.time >= start && p.time <= end)
  if (start > note.start && result[0]?.time !== start)
    result.unshift({ time: start, semitones: bendAtTime(curve, start) })
  // A control point at note-off describes the limit of the preceding ramp.
  // It does not extend the note or start a new one.
  if (points[points.length - 1].time > end && result.at(-1)?.time !== end) {
    const semitones = bendAtTime(curve, end)
    if (semitones !== (result.at(-1)?.semitones ?? 0)) result.push({ time: end, semitones })
  }
  return result
}
