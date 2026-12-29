// Validation set distinct from the examples in transcription.ts. All signals are synthetic.
import { readFile } from 'node:fs/promises'
import * as ort from 'onnxruntime-web'
import { NoteDecoder } from '../src/analysis/decoder'
import { infer } from '../src/analysis/inference'
import { copyWindow, sampleRate } from '../src/analysis/windows'
import { expandPeaks, shouldExpandPeaks } from '../src/analysis/overdrive'
import { measures } from './metrics'

const fixtures = [
  [35],
  [43],
  [55],
  [62],
  [70],
  [76],
  [36, 43, 48],
  [41, 48, 53],
  [43, 50, 55, 59, 62, 67],
  [48, 52, 55, 60, 64],
  [42, 49, 54, 57, 61, 66],
  [50, 57, 62, 66],
]
// Stress-test the same thresholds with a different soft clipper, staggered
// strings, detuning, unequal levels and deterministic low-level output noise.
function signal(pitches: number[], index: number, drive: number, stress: boolean) {
  const gain = [0.95, 0.3, 0.08][index % 3]
  const truth = pitches.map((pitch, k) => ({
    pitch,
    start: 0.14 + (stress ? 0.008 : 0.002) * k,
    end: 1.31,
  }))
  const pcm = new Float32Array(1.55 * sampleRate)
  for (const [k, { pitch, start, end }] of truth.entries()) {
    const cents = stress ? 5 * Math.sin(33 * k + index) : 0
    const f = 440 * 2 ** ((pitch - 69 + cents / 100) / 12)
    for (let i = Math.ceil(start * sampleRate); i < end * sampleRate; i++) {
      const t = i / sampleRate - start
      const a = 2 * Math.PI * f * t + 0.41 * k
      const envelope =
        Math.min(1, t * 280, (end - t - start) * 70) * Math.exp(-(1.05 + 0.1 * (index % 4)) * t)
      pcm[i] +=
        (stress ? 0.16 - 0.01 * k : 0.15) *
        envelope *
        (Math.sin(a) +
          0.4 * Math.sin(2 * a + 0.3) +
          0.19 * Math.sin(3 * a + 0.6) +
          0.08 * Math.sin(4 * a))
    }
  }
  let seed = 1234 + index
  for (let i = 0; i < pcm.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const x = pcm[i] * drive
    const clipped = stress ? x / Math.sqrt(1 + x * x) : Math.tanh(x)
    const noise = stress ? (seed / 2 ** 32 - 0.5) * 0.004 : 0
    pcm[i] = gain * ((drive ? clipped : pcm[i]) + noise)
  }
  return { pcm, truth, gain }
}

async function run() {
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(await readFile('engine/models/nmp.onnx'), {
    executionProviders: ['wasm'],
  })
  try {
    async function detect(pcm: Float32Array) {
      const decoder = new NoteDecoder({ threshold: 0.4, mode: 'electric', minDuration: 0.07 })
      const block = copyWindow(pcm, 0)
      decoder.push(await infer(ort, session, block), block, 0, pcm.length)
      return decoder.result()
    }
    const stress = process.argv.includes('--stress')
    type Score = ReturnType<typeof measures>
    const rows: {
      pitches: number[]
      drive: number
      gain: number
      select: boolean
      raw: Score
      expanded: Score
      gated: Score
    }[] = []
    for (const [index, pitches] of fixtures.entries()) {
      for (const drive of [0, 3, 7, 12]) {
        const { pcm, truth, gain } = signal(pitches, index, drive, stress)
        const select = shouldExpandPeaks(pcm)
        const raw = measures(truth, await detect(pcm))
        expandPeaks(pcm)
        const expanded = measures(truth, await detect(pcm))
        rows.push({ pitches, drive, gain, select, raw, expanded, gated: select ? expanded : raw })
      }
    }
    const summary = (['raw', 'expanded', 'gated'] as const).map((method) => {
      const total = rows.reduce(
        (t, row) => {
          const { n, m, tp } = row[method]
          return { n: t.n + n, m: t.m + m, tp: t.tp + tp }
        },
        { n: 0, m: 0, tp: 0 },
      )
      return { method, ...total, f1: (2 * total.tp) / (total.m + total.n) }
    })
    console.log(JSON.stringify({ stress, summary, rows }, null, 2))
  } finally {
    await session.release()
  }
}
void run()
