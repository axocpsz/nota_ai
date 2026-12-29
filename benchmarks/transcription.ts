import { readFile } from 'node:fs/promises'
import * as ort from 'onnxruntime-web'
import { NoteDecoder } from '../src/analysis/decoder'
import { infer } from '../src/analysis/inference'
import { step, sampleRate, copyWindow } from '../src/analysis/windows'
import { expandPeaks } from '../src/analysis/overdrive'
import { measures, type Event } from './metrics'
const strings = [40, 45, 50, 55, 59, 64]
const plucks = strings.map((pitch, i) => ({ pitch, start: 0.2 + i * 0.85, end: 0.91 + i * 0.85 }))
const chord = [40, 47, 52, 55, 59, 64].map((pitch) => ({ pitch, start: 0.2, end: 1.55 }))
function samples(reference: Event[], drive: number) {
  const pcm = new Float32Array(Math.ceil(sampleRate * (reference.at(-1)!.end + 0.25)))
  for (const { pitch, start, end } of reference) {
    const phase = 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12)
    for (let i = Math.ceil(start * sampleRate); i < end * sampleRate; i++) {
      const t = i / sampleRate - start
      const env = Math.min(t * 250, 1, (end - start - t) * 75) * Math.exp(-1.35 * t)
      pcm[i] +=
        0.16 *
        env *
        (Math.sin(t * phase) + 0.47 * Math.sin(2 * t * phase) + 0.21 * Math.sin(3 * t * phase))
    }
  }
  if (drive) for (let i = 0; i < pcm.length; i++) pcm[i] = Math.tanh(pcm[i] * drive) * 0.8
  return pcm
}
async function main() {
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(await readFile('engine/models/nmp.onnx'), {
    executionProviders: ['wasm'],
  })
  try {
    const out = []
    for (const [fixture, truth, drive] of [
      ['strings', plucks, 0],
      ['clipped', plucks, 12],
      ['chord', chord, 0],
      ['chord-clipped', chord, 6],
      [
        'A-major-clipped',
        [45, 52, 57, 61, 64].map((pitch) => ({ pitch, start: 0.1, end: 1.55 })),
        5,
      ],
      ['drop-d-clipped', [38, 45, 50].map((pitch) => ({ pitch, start: 0.1, end: 1.55 })), 7],
    ] as const) {
      for (const overdrive of [false, true]) {
        const pcm = samples(truth, drive)
        if (overdrive) expandPeaks(pcm)
        const profiles = (overdrive ? ['electric'] : ['auto', 'electric', 'mono']).map((mode) => ({
          mode,
          decoder: new NoteDecoder({ threshold: 0.4, mode, minDuration: 0.07 }),
        }))
        const before = performance.now()
        for (let offset = 0; offset < pcm.length; offset += step) {
          const block = copyWindow(pcm, offset)
          const prediction = await infer(ort, session, block)
          for (const { decoder } of profiles) decoder.push(prediction, block, offset, pcm.length)
        }
        const ms = Math.round(performance.now() - before)
        for (const { mode, decoder } of profiles)
          out.push({ fixture, mode, overdrive, ...measures(truth, decoder.result()), ms })
      }
    }
    console.log(JSON.stringify(out, null, 2))
  } finally {
    await session.release()
  }
}
void main()
