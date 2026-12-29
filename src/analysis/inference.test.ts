import { readFile } from 'node:fs/promises'
import * as ort from 'onnxruntime-web'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NoteDecoder } from './decoder'
import { transcribe } from './index'
import { infer } from './inference'
import { copyWindow, sampleRate, step, type AnalysisOptions } from './windows'

let session: ort.InferenceSession
beforeAll(async () => {
  ort.env.wasm.numThreads = 1
  const model = await readFile(new URL('../../engine/models/nmp.onnx', import.meta.url))
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
}, 30000)

afterAll(async () => {
  await session?.release()
})

function signal(duration: number, tones: [number, number, number][]) {
  const pcm = new Float32Array(Math.round(duration * sampleRate))
  for (const [pitch, start, end] of tones) {
    const frequency = 440 * 2 ** ((pitch - 69) / 12)
    for (let i = Math.floor(start * sampleRate); i < Math.floor(end * sampleRate); i++) {
      pcm[i] += 0.22 * Math.sin((2 * Math.PI * frequency * i) / sampleRate)
    }
  }
  return pcm
}

async function run(pcm: Float32Array, options: Partial<AnalysisOptions> = {}) {
  const decoder = new NoteDecoder({ threshold: 0.4, minDuration: 0.075, mode: 'auto', ...options })
  for (let offset = 0; offset < pcm.length; offset += step) {
    const block = copyWindow(pcm, offset)
    decoder.push(await infer(ort, session, block), block, offset, pcm.length)
  }
  return decoder.result()
}

describe('Spotify Basic Pitch • ONNX Runtime WASM CPU', () => {
  it('discards silence and rejects non-finite samples', async () => {
    expect(await run(signal(0.3, []), { threshold: 0 })).toEqual([])
    await expect(run(Float32Array.of(0, Number.NaN))).rejects.toThrow('отсчёты')
  })
  it('recognises three simultaneous pitches from synthetic oscillators', async () => {
    const notes = await run(
      signal(1.4, [
        [60, 0.1, 1.3],
        [64, 0.1, 1.3],
        [67, 0.1, 1.3],
      ]),
    )
    expect(notes.map((n) => n.pitch).sort()).toEqual([60, 64, 67])
    for (const n of notes) {
      expect(Math.abs(n.start - 0.1)).toBeLessThan(0.05)
      expect(Math.abs(n.end - 1.3)).toBeLessThan(0.1)
      expect(n.confidence).toBeGreaterThanOrEqual(0.4)
      expect(n.velocity).toBeGreaterThan(0)
      expect(n.velocity).toBeLessThanOrEqual(127)
    }
  })
  it('keeps a sustained note across windows and separates attacks after a rest', async () => {
    const pcm = signal(4, [
      [69, 0.1, 2.1],
      [69, 2.3, 2.9],
      [57, 3.1, 3.8],
    ])
    const notes = await run(pcm, { mode: 'mono' })
    expect(notes.map((n) => n.pitch)).toEqual([69, 69, 57])
    expect(Math.abs(notes[0].end - 2.1)).toBeLessThan(0.06)
    expect(notes[1].start - notes[0].end).toBeGreaterThan(0.12)
    expect(notes[2].end).toBeLessThanOrEqual(4)
  })
  it('respects optional range and minimum duration', async () => {
    const pcm = signal(1.4, [
      [40, 0.1, 0.8],
      [69, 1.0, 1.2],
    ])
    expect((await run(pcm, { mode: 'electric', maxHz: 220 })).map((n) => n.pitch)).toEqual([40])
    expect(await run(pcm, { minDuration: 0.9 })).toEqual([])
  })
  it('does not open a worker for cancelled tasks or empty input', async () => {
    const pcm = signal(0.1, [])
    const opts = { threshold: 0.4, minDuration: 0.1, mode: 'auto' }
    await expect(transcribe(pcm, opts, () => {}, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
    await expect(
      transcribe(new Float32Array(), opts, () => {}, new AbortController().signal),
    ).rejects.toThrow('фрагмент')
    expect(pcm.length).toBe(2205)
  })
})
