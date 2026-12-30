// Spotify Basic Pitch ICASSP 2022. Each prediction has 172 rows, including
// 15 rows of context on each side. All offsets are absolute sample positions.
export const sampleRate = 22_050
export const hop = 256
export const inputLength = 2 * sampleRate - hop
export const margin = 15
export const outputRows = 172
export const usefulRows = outputRows - 2 * margin
export const step = inputLength - 2 * margin * hop
export const bins = 88
export const firstMidi = 21

export function copyWindow(samples: Float32Array, offset: number) {
  const block = new Float32Array(inputLength)
  const from = offset - margin * hop
  const to = Math.min(samples.length, from + block.length)
  block.set(samples.subarray(Math.max(0, from), to), Math.max(0, -from))
  return block
}

export type Prediction = {
  notes: Float32Array
  attacks: Float32Array
  contours: Float32Array
}

export interface AnalysisOptions {
  threshold: number
  minDuration: number
  mode: string
  minHz?: number
  maxHz?: number
}

export interface Detection {
  pitch: number
  start: number
  end: number
  velocity: number
  confidence: number
  pitchBends?: { time: number; semitones: number }[]
  technique?: string
  tentative?: boolean
}

export const pianoRate = 16000
export const pianoStep = 8 * pianoRate
export function pianoWindow(samples: Float32Array, offset: number) {
  const block = new Float32Array(10 * pianoRate)
  const from = offset - pianoRate
  block.set(samples.subarray(Math.max(0, from), from + block.length), Math.max(0, -from))
  return block
}

export type InputMessage =
  | { type: 'init'; options: AnalysisOptions; length: number; piano?: ArrayBuffer }
  | { type: 'block'; block: Float32Array }

export type OutputMessage =
  | { type: 'next'; offset: number }
  | { type: 'complete'; notes: Detection[] }
  | { type: 'error'; message: string }
