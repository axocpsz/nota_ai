import type { Note, Track } from '../core/model'

export function staffMode(track: Track) {
  if (track.percussion) return 'treble'
  if (track.staffMode) return track.staffMode
  if (track.program === 0) return 'grand'
  if (track.program >= 32 && track.program <= 39) return 'bass'
  const mean = track.notes.reduce((sum, n) => sum + n.pitch, 0) / track.notes.length
  return mean < 59 ? 'bass' : 'treble'
}
export function lowerStaff(n: Note, split = 60) {
  return n.staff === undefined ? n.pitch < split : n.staff === 2
}

// An elastic time axis keeps the ruler, cursor, selection and hit-testing in sync.
// Give successive attacks space, while keeping truly simultaneous chord members aligned.
export function scoreAxis(notes: Note[], bar: number, zoom: number) {
  const anchors = [0]
  const pixels = [0]
  const starts = new Map<string, number>()
  const ordered = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const slope = Math.max(zoom, 72 / bar)
  let current = -1
  const pitches = new Set<number>()
  let previousPad = 0
  // Chords with adjacent pitches can extend left or right of the stem.
  // Reserve additional columns for seconds and stacked accidentals.
  function flush() {
    if (current < 0) return
    const sorted = [...pitches].sort((a, b) => a - b)
    let pad = 0
    for (let i = 0, j = 0; i < sorted.length; i++) {
      while (sorted[i] - sorted[j] > 3) j++
      pad = Math.max(pad, (i - j) * 16)
    }
    append(current, 52 + previousPad + pad)
    previousPad = pad
  }
  function append(t: number, minGap: number) {
    const i = anchors.length - 1
    if (t <= anchors[i] + 1e-8) return
    anchors.push(t)
    pixels.push(pixels[i] + Math.max((t - anchors[i]) * slope, minGap))
  }
  for (const n of ordered) {
    const first = Math.floor(n.start / bar + 1e-9) * bar
    if (current < first || n.start - current > 0.045 || pitches.has(n.pitch)) {
      flush()
      if (current < first) {
        append(first, 48 + previousPad)
        previousPad = 0
      }
      current = n.start
      pitches.clear()
    }
    starts.set(n.id, current)
    pitches.add(n.pitch)
  }
  flush()
  if (current >= 0) append((Math.floor(current / bar) + 1) * bar, 48 + previousPad)
  function project(v: number, source: number[], target: number[], scale: number) {
    let lo = 0,
      hi = source.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (source[mid] <= v) lo = mid
      else hi = mid
    }
    const ratio =
      hi === source.length ? scale : (target[hi] - target[lo]) / (source[hi] - source[lo])
    return target[lo] + (v - source[lo]) * ratio
  }
  return {
    pixel: (time: number) => project(time, anchors, pixels, slope),
    seconds: (x: number) => project(x, pixels, anchors, 1 / slope),
    starts,
  }
}

// A separate, optional engraving pass for a pianist reading a noisy performance.
// Group near attacks, shorten pedal overlaps on each staff and leave stored
// events (including the original durations used by MIDI) untouched.
export function printVoice(notes: Note[], bpm: number) {
  const step = 60 / bpm / 4
  const groups: { at: number; notes: Note[] }[] = []
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  for (const n of sorted) {
    const previous = groups.at(-1)
    const at = Math.round(n.start / step)
    if (
      previous &&
      (at <= previous.at || n.start - previous.notes[0].start <= 0.045) &&
      !previous.notes.some((other) => other.pitch === n.pitch)
    ) {
      previous.notes.push(n)
    } else {
      groups.push({ at: Math.max(at, previous ? previous.at + 1 : 0), notes: [n] })
    }
  }
  return groups.flatMap(({ at, notes }, i) => {
    const start = at * step
    const next = groups[i + 1]?.at ?? Infinity
    const duration = notes
      .map((n) => Math.max(1, Math.round(n.duration / step)))
      .sort((a, b) => a - b)
    const end = Math.min(at + duration[Math.floor(duration.length / 2)], next) * step
    return notes.map((n) => ({ ...n, start, end, duration: end - start }))
  })
}
