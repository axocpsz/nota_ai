import {
  bins,
  firstMidi,
  hop,
  margin,
  sampleRate,
  step,
  usefulRows,
  type AnalysisOptions,
  type Detection,
  type Prediction,
} from './windows'

interface ActiveNote {
  start: number
  end: number
  frames: number
  sum: number
  power: number
  bends: { time: number; semitones: number }[]
}

const ranges: Record<string, [number, number]> = {
  electric: [27, 96],
  acoustic: [28, 91],
  bass: [21, 76],
  vocal: [28, 96],
}

function bendAt(contours: Float32Array, row: number, bin: number) {
  // Three contour bins per semitone. Prefer a nearby ridge in a chord.
  let shift = 0
  let best = 0.25
  const center = bin * 3
  for (let i = Math.max(-6, -center); i <= Math.min(6, bins * 3 - 1 - center); i++) {
    const score = contours[row * bins * 3 + center + i] * Math.exp((-i * i) / 32)
    if (score > best) {
      best = score
      shift = i
    }
  }
  return shift / 3
}

function articulation(note: Detection, bends: ActiveNote['bends']) {
  if (bends.length < 5) return
  const points: ActiveNote['bends'] = []
  let lowest = 0
  let highest = 0
  let transitions = 0
  let direction = 0
  for (let i = 1; i < bends.length - 1; i++) {
    const filtered = [bends[i - 1].semitones, bends[i].semitones, bends[i + 1].semitones].sort(
      (a, b) => a - b,
    )[1]
    if (points.length && points[points.length - 1].semitones === filtered) continue
    if (points.length) {
      const trend = Math.sign(filtered - points[points.length - 1].semitones)
      if (direction && trend !== direction) transitions++
      direction = trend
    }
    points.push({ time: bends[i].time, semitones: filtered })
    lowest = Math.min(lowest, filtered)
    highest = Math.max(highest, filtered)
  }
  if (points.length < 2) return
  const duration = note.end - note.start
  if (
    transitions >= 3 &&
    transitions / duration >= 5 &&
    transitions / duration <= 18 &&
    highest - lowest >= 1 / 3
  ) {
    note.technique = 'vibrato'
  } else if (highest >= 2 / 3 && duration >= 0.14 && points.some((p) => p.semitones === 0)) {
    note.technique = points[0].semitones > 0 ? 'release' : 'bend'
  }
  if (note.technique) {
    note.pitchBends = points
    note.tentative = true
  }
}

// Streaming hysteresis lets sustained notes cross any number of windows without
// retaining a duration-sized salience matrix. Times are integer sample indices.
export class NoteDecoder {
  private active = new Map<number, ActiveNote>()
  private notes: Detection[] = []
  private readonly options: AnalysisOptions
  private readonly monophonic: boolean
  private readonly guitar: boolean
  private readonly minBin: number
  private readonly maxBin: number
  private readonly open: number
  private readonly sustain: number
  private readonly gap: number

  constructor(options: AnalysisOptions) {
    this.options = options
    this.monophonic = options.mode === 'mono' || options.mode === 'vocal'
    this.guitar =
      options.mode === 'electric' || options.mode === 'acoustic' || options.mode === 'bass'
    const [min, max] = ranges[options.mode] ?? [21, 108]
    const midi = (hz: number) => 69 + 12 * Math.log2(hz / 440)
    this.minBin = Math.max(min, options.minHz ? Math.ceil(midi(options.minHz)) : min) - firstMidi
    this.maxBin = Math.min(max, options.maxHz ? Math.floor(midi(options.maxHz)) : max) - firstMidi
    this.open = Math.max(0.22, options.threshold * 0.8)
    this.sustain = Math.max(0.17, options.threshold * 0.65)
    this.gap = Math.round(sampleRate * (this.guitar ? 0.055 : 0.075))
  }

  private finish(bin: number) {
    const active = this.active.get(bin)
    if (!active) return
    this.active.delete(bin)
    const confidence = active.sum / active.frames
    if (
      confidence < this.options.threshold ||
      active.end - active.start < this.options.minDuration * sampleRate
    )
      return
    const db = 10 * Math.log10(Math.max(1e-10, active.power / active.frames))
    const loudness = Math.max(0, Math.min(1, (db + 65) / 65))
    const note: Detection = {
      pitch: bin + firstMidi,
      start: active.start / sampleRate,
      end: active.end / sampleRate,
      confidence,
      velocity: Math.max(1, Math.min(127, Math.round(127 * Math.sqrt(confidence * loudness)))),
    }
    if (this.guitar) articulation(note, active.bends)
    this.notes.push(note)
  }

  push(prediction: Prediction, block: Float32Array, offset: number, length: number) {
    const { notes, attacks, contours } = prediction
    for (let i = 0; i < usefulRows; i++) {
      const row = i + margin
      const start = offset + i * hop
      const end = Math.min(start + hop, offset + step, length)
      if (start >= end) break
      let power = 0
      for (let j = 0; j < end - start; j++) power += block[row * hop + j] ** 2
      power /= end - start
      let selected = -1
      if (this.monophonic) {
        let best = 0
        for (let bin = this.minBin; bin <= this.maxBin; bin++) {
          const value = notes[row * bins + bin] + (this.active.has(bin) ? 0.045 : 0)
          if (value > best) {
            best = value
            selected = bin
          }
        }
        // A new leader must be strong enough to start a note.
        if (selected >= 0 && notes[row * bins + selected] >= this.open) {
          for (const other of this.active.keys()) if (other !== selected) this.finish(other)
        }
      }
      for (let bin = this.minBin; bin <= this.maxBin; bin++) {
        const k = row * bins + bin
        const salience = notes[k]
        const attack = attacks[k]
        const old = this.active.get(bin)
        if (old && start - old.end > this.gap) this.finish(bin)
        if ((this.monophonic && selected !== bin) || power < 1e-10) continue
        const held = this.active.get(bin)
        if (salience < (held ? this.sustain : this.open)) continue
        // Suppress weak, simultaneous higher harmonics from a driven amp.
        if (
          !held &&
          this.options.mode === 'electric' &&
          [19, 24, 28, 31].some(
            (distance) =>
              bin - distance >= this.minBin &&
              notes[k - distance] > 1.65 * salience &&
              attack < 0.45,
          )
        )
          continue
        if (
          held &&
          attack > 0.55 &&
          attack > attacks[k - bins] &&
          attack >= attacks[k + bins] &&
          start - held.start > sampleRate * Math.max(this.options.minDuration, 0.08) &&
          (start - held.end > hop || notes[k - 3 * bins] < salience * 0.72)
        )
          this.finish(bin)

        const state = this.active.get(bin) ?? { start, end, frames: 0, sum: 0, power: 0, bends: [] }
        state.frames++
        state.end = end
        state.sum += salience
        state.power += power
        if (this.guitar && state.frames % 2 === 1) {
          state.bends.push({ time: start / sampleRate, semitones: bendAt(contours, row, bin) })
        }
        this.active.set(bin, state)
      }
    }
  }

  result(): Detection[] {
    for (const bin of this.active.keys()) this.finish(bin)
    return this.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  }
}
