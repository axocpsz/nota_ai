import { it, expect } from 'vitest'
import { automaticThreshold } from '../src/analysis/threshold'
import { newTrack } from '../src/core/model'
import { instrumentMode, unscored } from '../src/services/stems'
import type { Clip } from '../src/services/audio'
it('adjusts only to the selected signal and ignores overall gain and silence', () => {
  const peaks = Float32Array.from([
    ...Array(20).fill(0.8),
    ...Array(10).fill(0.01),
    ...Array(10).fill(0.8),
  ])
  expect(automaticThreshold(peaks, 4, 0, 2)).toBe(0.44)
  expect(automaticThreshold(peaks, 4, 2, 4)).toBe(0.32)
  expect(
    automaticThreshold(
      peaks.map((v) => v * 0.1),
      4,
      2,
      4,
    ),
  ).toBe(0.32)
  expect(automaticThreshold(new Float32Array(200), 4, 0, 4)).toBe(0.4)
  expect(peaks[0]).toBeCloseTo(0.8)
})
it('protects edited tracks, including intentionally removed notes', () => {
  const t = { ...newTrack(), audioId: 'a' }
  const clips = new Map([['a', {} as Clip]])
  expect(unscored(t, clips)).toBe(true)
  expect(
    unscored(
      { ...t, raw: [{ pitch: 54, start: 0, end: 1, velocity: 80, confidence: 0.6 }] },
      clips,
    ),
  ).toBe(false)
  expect([0, 33, 27, 53, 80].map((program) => instrumentMode({ ...t, program }))).toEqual([
    'piano',
    'bass',
    'electric',
    'vocal',
    'poly',
  ])
  expect(instrumentMode({ ...t, percussion: true })).toBe('drums')
})
