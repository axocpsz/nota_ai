import { expect, it } from 'vitest'
import { measures } from '../benchmarks/metrics'
it('scores duplicated, octave-shifted and truncated events independently', () => {
  const a = { start: 0, end: 1, pitch: 40 },
    b = { start: 1, end: 2, pitch: 45 },
    c = { start: 2, end: 3, pitch: 50 }
  const m = measures([a, b, c], [a, a, { ...b, pitch: 57 }, { ...c, end: 2.5 }])
  expect(m).toMatchObject({
    tp: 1,
    precision: 0.25,
    recall: 1 / 3,
    onset: 1,
    pitch: 2 / 3,
    offset: 2 / 3,
    f1: 2 / 7,
  })
  expect(measures([], []).f1).toBeNull()
})
import { expandPeaks } from '../src/analysis/overdrive'
it('expands saturated peaks symmetrically and preserves silence and headroom', () => {
  const pcm = Float32Array.of(-0.8, -0.4, 0, 0.4, 0.8)
  expandPeaks(pcm)
  expect(pcm[0]).toBeCloseTo(-0.8)
  expect(pcm[3]).toBeLessThan(0.4)
  expect(pcm[1]).toBe(-pcm[3])
  expect(pcm[2]).toBe(0)
  const silence = new Float32Array(20)
  expandPeaks(silence)
  expect(silence).toEqual(new Float32Array(20))
})
