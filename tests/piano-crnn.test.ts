import * as ort from 'onnxruntime-web'
import { describe, expect, it, vi } from 'vitest'
import { PianoDecoder } from '../src/analysis/piano'

const opts = { threshold: 0.4, minDuration: 0.05, mode: 'piano' }
const block = () => new Float32Array(160_000)

// Deterministic output tensors exercise the streaming decoder without fetching
// the optional checkpoint. Times below are 10 ms frames within a 10 s block.
function fixture() {
  const values = () => new Float32Array(1001 * 88)
  const onset = values(),
    release = values(),
    activity = values(),
    velocity = values()
  const at = (frame: number, pitch: number) => frame * 88 + pitch - 21
  function key(pitch: number, start: number, stop: number, strength = 0.85, dynamic = 0.5) {
    onset[at(start, pitch)] = strength
    velocity[at(start, pitch)] = dynamic
    for (let i = start; i < stop; i++) activity[at(i, pitch)] = 0.95
    release[at(stop, pitch)] = 0.8
  }
  const tensor = (data: Float32Array) => new ort.Tensor('float32', data, [1, 1001, 88])
  const pedal = new ort.Tensor('float32', new Float32Array(1001), [1, 1001, 1])
  const disposed = vi.spyOn(pedal, 'dispose')
  const run = vi.fn(async ({ waveform }: { waveform: ort.Tensor }) => {
    expect(waveform.dims).toEqual([1, 160000])
    return {
      reg_onset_output: tensor(onset),
      reg_offset_output: tensor(release),
      frame_output: tensor(activity),
      velocity_output: tensor(velocity),
      pedal_frame_output: pedal,
    }
  })
  return { key, session: { run } as unknown as ort.InferenceSession, disposed, onset, at }
}

describe('Kong high-resolution piano decoder', () => {
  it('joins a sustained key across windows, skips context and closes the final key at the sample boundary', async () => {
    const first = fixture(),
      second = fixture()
    first.key(36, 20, 50)
    first.key(69, 840, 950)
    first.key(72, 900, 930)
    second.key(69, 40, 150)
    second.key(69, 170, 300)
    const decoder = new PianoDecoder(opts)
    const length = 144017
    await decoder.push(ort, first.session, block(), 0, length)
    expect(decoder.result()).toEqual([])
    await decoder.push(ort, second.session, block(), 128000, length)
    const notes = decoder.result()
    expect(notes).toHaveLength(2)
    expect(notes[0]).toMatchObject({ pitch: 69, start: 7.4, end: 8.5, velocity: 64 })
    expect(notes[1]).toMatchObject({ pitch: 69, start: 8.7, end: length / 16000 })
    expect(first.disposed).toHaveBeenCalledOnce()
    expect(second.disposed).toHaveBeenCalledOnce()
  })

  it('preserves simultaneous attacks, velocities and adjacent strikes of the same key', async () => {
    const f = fixture()
    f.key(67, 100, 160, 0.9, 1)
    f.key(60, 100, 130, 0.85, 0)
    f.key(60, 130, 160, 0.8, 0.75)
    const decoder = new PianoDecoder(opts)
    await decoder.push(ort, f.session, block(), 0, 16000)
    const notes = decoder.result()
    expect(notes.map((n) => [n.pitch, n.start, n.end, n.velocity])).toEqual([
      [60, 0, 0.3, 1],
      [67, 0, 0.6, 127],
      [60, 0.3, 0.6, 96],
    ])
    expect(notes[0].confidence).toBeCloseTo(0.85)
  })

  it('honours the onset threshold, duration and frequency range', async () => {
    const f = fixture()
    f.key(68, 120, 165)
    f.key(70, 120, 165)
    f.key(69, 105, 107)
    f.key(69, 125, 155, 0.3)
    f.key(69, 170, 190)
    const decoder = new PianoDecoder({ ...opts, minHz: 440, maxHz: 440 })
    await decoder.push(ort, f.session, block(), 0, 16000)
    expect(decoder.result()).toMatchObject([{ pitch: 69, start: 0.7, end: 0.9 }])
  })

  it('interpolates onset peaks and ends keys when frame confidence falls', async () => {
    const f = fixture()
    f.key(21, 150, 180, 1)
    f.onset[f.at(151, 21)] = 0.5
    const decoder = new PianoDecoder(opts)
    await decoder.push(ort, f.session, block(), 0, 16000)
    expect(decoder.result()[0].start).toBeCloseTo(0.5025, 6)
    expect(decoder.result()[0].end).toBeCloseTo(0.8)
  })

  it('rejects invalid PCM, out-of-order windows and nonfinite model predictions', async () => {
    const f = fixture(),
      decoder = new PianoDecoder(opts)
    await expect(decoder.push(ort, f.session, Float32Array.of(1), 0, 1000)).rejects.toThrow()
    await expect(decoder.push(ort, f.session, block(), 128000, 144000)).rejects.toThrow()
    f.onset[42] = NaN
    await expect(decoder.push(ort, f.session, block(), 0, 144000)).rejects.toThrow(
      'reg_onset_output',
    )
    expect(f.disposed).toHaveBeenCalledOnce()
  })
})
