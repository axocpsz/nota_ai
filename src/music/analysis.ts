import { pitches, type Note } from '../core/model'

// Krumhansl–Kessler pitch-class profiles, scored with Pearson correlation.
const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const minor = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function normalized(data: number[]) {
  const mean = data.reduce((a, b) => a + b) / 12
  const delta = data.map((v) => v - mean)
  const norm = Math.hypot(...delta)
  return norm < 1e-10 ? delta.map(() => 0) : delta.map((v) => v / norm)
}

/** A single note or ambiguous pitch histogram is not evidence of a key. */
export function detectKey(notes: Note[]): string {
  const energy = Array<number>(12).fill(0)
  for (const n of notes)
    energy[n.pitch % 12] += (n.end - n.start) * Math.sqrt(n.velocity / 127) * (n.confidence ?? 1)
  if (energy.filter(Boolean).length < 3) return ''
  const data = normalized(energy)
  let key = '',
    score = 0.4,
    runnerUp = -Infinity
  for (const profile of [major, minor]) {
    const weights = normalized(profile)
    for (let root = 0; root < 12; root++) {
      const correlation = weights.reduce((sum, w, i) => sum + w * data[(root + i) % 12], 0)
      if (correlation > score) {
        runnerUp = score
        score = correlation
        key = pitches[root] + (profile === minor ? 'm' : '')
      } else runnerUp = Math.max(runnerUp, correlation)
    }
  }
  return score - runnerUp < 0.015 ? '' : key
}

const chordTemplates: [string, number[]][] = [
  ['maj7', [0, 4, 7, 11]],
  ['7', [0, 4, 7, 10]],
  ['m7', [0, 3, 7, 10]],
  ['m7♭5', [0, 3, 6, 10]],
  ['dim7', [0, 3, 6, 9]],
  ['', [0, 4, 7]],
  ['m', [0, 3, 7]],
  ['dim', [0, 3, 6]],
  ['aug', [0, 4, 8]],
  ['sus4', [0, 5, 7]],
  ['sus2', [0, 2, 7]],
  ['5', [0, 7]],
]
export function chordAt(notes: Note[], time: number): string {
  const pcs = new Set<number>()
  let bass = Infinity
  for (const note of notes) {
    if (note.start <= time && time < note.end) {
      pcs.add(note.pitch % 12)
      bass = Math.min(bass, note.pitch)
    }
  }
  if (pcs.size < 2) return ''
  for (let i = 0; i < 12; i++) {
    const root = (bass + i) % 12
    if (!pcs.has(root)) continue
    for (const [suffix, tones] of chordTemplates) {
      if (tones.length === pcs.size && tones.every((v) => pcs.has((root + v) % 12))) {
        return pitches[root] + suffix + (i ? '/' + pitches[bass % 12] : '')
      }
    }
  }
  return ''
}

// Collapse near-simultaneous attacks, then vote for periodicity over
// several neighbouring onsets. IOI alone cannot resolve every half/double tempo.
export function detectBpm(notes: Note[]): number | null {
  const times: number[] = []
  for (const start of notes.map((n) => n.start).sort((a, b) => a - b)) {
    if (!times.length || start - times[times.length - 1] > 0.055) times.push(start)
  }
  if (times.length < 4 || times[times.length - 1] - times[0] < 0.6) return null
  const histogram = new Float64Array(4001)
  for (let i = 0; i < times.length; i++) {
    for (let j = i + 1; j < times.length && j <= i + 8; j++) {
      const distance = times[j] - times[i]
      if (distance > 4) break
      histogram[Math.round(distance * 1000)] += 1 / Math.sqrt(j - i)
    }
  }
  const intervals = Array.from(histogram.keys()).filter((i) => histogram[i] > 0)
  let best = 0,
    bpm = 0
  for (let candidate = 44; candidate <= 220; candidate++) {
    const period = 60000 / candidate
    let votes = 0
    for (const i of intervals) {
      const size = i / period
      const beat = Math.round(size)
      const error = Math.abs(size - beat)
      const weight = beat === 1 ? 1 : beat > 1 ? 0.68 : 0
      votes +=
        histogram[i] *
        Math.max(
          weight * Math.exp(-((error / 0.1) ** 2)),
          0.43 * Math.exp(-(((error - 0.5) / 0.08) ** 2)),
        )
    }
    const score = votes * (1 - 0.055 * Math.abs(Math.log2(candidate / 112)))
    if (score > best) {
      best = score
      bpm = candidate
    }
  }
  return best >= histogram.reduce((a, b) => a + b, 0) * 0.32 ? bpm : null
}

const majorFifths = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5]
const minorFifths = [-3, 4, -1, 6, 1, -4, 3, -2, 5, 0, -5, 2]
export function signature(key: string) {
  const minor = key.endsWith('m')
  const root = pitches.indexOf(key.replace(/m$/, '').replace('#', '♯'))
  if (root < 0) return undefined
  return { fifths: (minor ? minorFifths : majorFifths)[root], minor }
}

// Compare repeatable downbeat accents, allowing an unknown starting phase.
// A flat pulse, a binary alternation or an ambiguous accent cycle stays unknown.
export function detectMeter(notes: Note[], bpm: number): number | null {
  if (!Number.isFinite(bpm) || bpm <= 0 || notes.length < 9) return null
  const period = 60 / bpm
  const beats = new Map<number, number>()
  const origin = notes.reduce((min, n) => Math.min(min, n.start), Infinity)
  for (const n of notes) {
    const time = (n.start - origin) / period
    const beat = Math.round(time)
    if (Math.abs(time - beat) > 0.16) continue
    beats.set(beat, Math.max(beats.get(beat) ?? 0, n.velocity))
  }
  if (beats.size < 9) return null
  function evaluate(meter: number) {
    const values = Array.from({ length: meter }, () => [] as number[])
    for (const [beat, v] of beats) values[beat % meter].push(v)
    if (values.some((v) => v.length < 3)) return 0
    const phases = values
      .map((group) => {
        const mean = group.reduce((sum, v) => sum + v, 0) / group.length
        const deviation = Math.sqrt(
          group.reduce((sum, v) => sum + (v - mean) ** 2, 0) / group.length,
        )
        return { mean, deviation }
      })
      .sort((a, b) => b.mean - a.mean)
    const diff = phases[0].mean - phases[1].mean
    if (diff < Math.max(9, phases[0].mean * 0.12)) return 0
    const variation = phases.reduce((v, p) => v + p.deviation, 0) / meter
    return diff / (4 + variation + phases[0].deviation)
  }
  const triple = evaluate(3),
    quadruple = evaluate(4)
  if (Math.max(triple, quadruple) < 1.8 || Math.abs(triple - quadruple) < 0.7) return null
  return triple > quadruple ? 3 : 4
}
