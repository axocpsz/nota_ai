import { describe, expect, it } from 'vitest'
import { parseMidi } from 'midi-file'
import { drums } from '../src/analysis/drums'
import { detectMeter } from '../src/music/analysis'
import { midi } from '../src/music/midi'
import { newProject, newTrack, note } from '../src/core/model'

const rate = 22050
const analyze = (samples: Float32Array, threshold = 0.4) =>
  drums(samples, threshold, () => {}, new AbortController().signal)
function strike(samples: Float32Array, pitch: number, time: number, amplitude = 0.8) {
  let seed = 5,
    last = 0
  for (let i = 0; i < 0.2 * rate; i++) {
    const t = i / rate
    const noise = 2 * ((seed = (seed * 48271) % 2147483647) / 2147483647) - 1
    const sample =
      pitch === 36
        ? Math.sin(2 * Math.PI * 62 * t) * Math.exp(-t * 24)
        : pitch === 38
          ? (noise * 0.55 + 0.45 * Math.sin(2 * Math.PI * 223 * t)) * Math.exp(-t * 29)
          : 0.5 * (noise - last) * Math.exp(-t * 81)
    samples[Math.round(time * rate) + i] += amplitude * sample
    last = noise
  }
}

describe('isolated percussion DSP', () => {
  it('detects kick, snare and closed hats without modifying the source', async () => {
    const samples = new Float32Array(2 * rate)
    strike(samples, 36, 0)
    strike(samples, 38, 0.417)
    strike(samples, 42, 0.8)
    strike(samples, 36, 1.3, 0.22)
    const source = samples.slice()
    const result = await analyze(samples)
    expect(result.map((n) => n.pitch)).toEqual([36, 38, 42, 36])
    result.forEach((n, i) => {
      expect(Math.abs(n.start - [0, 0.417, 0.8, 1.3][i])).toBeLessThan(0.01)
      expect(n.confidence).toBeNull()
      expect(n.end).toBeGreaterThan(n.start)
      expect(n.velocity).toBeGreaterThan(0)
      expect(n.velocity).toBeLessThanOrEqual(127)
    })
    expect(result[0].velocity).toBeGreaterThan(result[3].velocity)
    expect(samples.every((v, i) => v === source[i])).toBe(true)
  })
  it('does not report silence and increases the gate for soft hits', async () => {
    const buffer = new Float32Array(rate)
    expect(await analyze(buffer)).toEqual([])
    strike(buffer, 36, 0.1, 0.015)
    expect(await analyze(buffer, 0.2)).toHaveLength(1)
    expect(await analyze(buffer, 0.92)).toEqual([])
  })
  it('reports progress and handles repeated attacks across batch boundaries', async () => {
    const buffer = new Float32Array(rate * 12)
    strike(buffer, 42, 5.08)
    strike(buffer, 42, 5.18)
    strike(buffer, 42, 10.22)
    const values: number[] = []
    const result = await drums(buffer, 0.4, (f) => values.push(f), new AbortController().signal)
    expect(values.length).toBeGreaterThanOrEqual(4)
    expect(values[0]).toBe(0)
    expect(values.at(-1)).toBe(1)
    expect(values).toEqual(values.slice().sort((a, b) => a - b))
    expect(result.map((n) => n.pitch)).toEqual([42, 42, 42])
  })
  it('cancels work on request, including a request after progress', async () => {
    const ctrl = new AbortController()
    await expect(
      drums(
        new Float32Array(rate * 8),
        0.4,
        (f) => {
          if (f > 0) ctrl.abort()
        },
        ctrl.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(drums(new Float32Array(rate), 0.4, () => {}, ctrl.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
  it('rejects empty or corrupt PCM', async () => {
    await expect(analyze(new Float32Array(0))).rejects.toThrow()
    await expect(analyze(new Float32Array([0, NaN]))).rejects.toThrow()
    await expect(analyze(new Float32Array(64), 2)).rejects.toThrow()
  })
})

const hit = (velocity: number, start: number, pitch = 36) =>
  note({ pitch, velocity, start, end: start + 0.06, confidence: null }, 'drums')
describe('accent cycle detection', () => {
  it.each([3, 4])('detects %i/4 with phase offset and imperfect timing', (meter) => {
    const notes = Array.from({ length: 24 }, (_, i) =>
      hit((i % meter === 1 ? 116 : 65) + (i % 7), 0.1 + i * 0.5 + Math.sin(i) * 0.023),
    )
    expect(detectMeter(notes.reverse(), 120)).toBe(meter)
  })
  it('leaves silence, short clips, weak contrast and ambiguous duple pulses undecided', () => {
    expect(detectMeter([], 120)).toBeNull()
    for (const velocity of [[80], [66, 108], [86, 85, 90], [108, 68, 108, 68]]) {
      const notes = Array.from({ length: 24 }, (_, i) =>
        hit(velocity[i % velocity.length], i * 0.5),
      )
      expect(detectMeter(notes, 120)).toBeNull()
      expect(detectMeter(notes, NaN)).toBeNull()
    }
    expect(
      detectMeter(
        Array.from({ length: 8 }, (_, i) => hit(i % 4 ? 60 : 120, i * 0.5)),
        120,
      ),
    ).toBeNull()
  })
})
describe('percussion MIDI', () => {
  it.each([0, 1] as const)(
    'uses GM channel 10 in format %i without reducing melodic capacity',
    (format) => {
      const p = newProject()
      p.tracks = Array.from({ length: 15 }, () => ({ ...newTrack(), notes: [hit(80, 0, 60)] }))
      p.tracks.splice(2, 0, {
        ...newTrack('Ударные'),
        percussion: true,
        notes: [hit(98, 0, 36), hit(84, 0.25, 38), hit(70, 0.5, 42)],
      })
      const parts = parseMidi(midi(p, format)).tracks
      const all = parts.flat()
      const kit = all.filter((event) => 'channel' in event && event.channel === 9)
      expect(kit.filter((e) => e.type === 'noteOn').map((e) => e.noteNumber)).toEqual([36, 38, 42])
      expect(kit.filter((e) => e.type === 'noteOff')).toHaveLength(3)
      expect(kit.some((e) => e.type === 'programChange')).toBe(false)
      expect(new Set(all.filter((e) => e.type === 'noteOn').map((e) => e.channel)).size).toBe(16)
    },
  )
})
