import { it, expect } from 'vitest'
import { shouldExpandPeaks } from '../src/analysis/overdrive'
import { sampleRate } from '../src/analysis/windows'

function chord(drive: number, solo = false, hard = false) {
  const frequencies = solo ? [110] : [73.42, 110, 146.83]
  return Float32Array.from({ length: sampleRate }, (_, i) => {
    const t = i / sampleRate
    const envelope = 0.16 * Math.min(250 * t, 1) * Math.exp(-1.35 * t)
    let signal = 0
    for (const f of frequencies) {
      const phase = t * 2 * Math.PI * f
      signal +=
        envelope * (Math.sin(phase) + 0.47 * Math.sin(2 * phase) + 0.21 * Math.sin(3 * phase))
    }
    if (!drive) return signal
    return hard ? Math.min(1, Math.max(-1, signal * drive)) : Math.tanh(signal * drive)
  })
}

it('recommends expansion for irregular saturated chords regardless of output level', () => {
  const pcm = chord(7)
  const copy = pcm.slice()
  for (const gain of [1, 0.2, 0.03]) {
    expect(shouldExpandPeaks(pcm.map((x) => gain * x))).toBe(true)
  }
  expect(shouldExpandPeaks(pcm)).toBe(true)
  expect(pcm).toEqual(copy)
})
it('skips clean and hard clipped chords and strongly saturated single notes', () => {
  for (const signal of [chord(0), chord(7, false, true), chord(15, true)]) {
    expect(shouldExpandPeaks(signal)).toBe(false)
  }
})
it('declines short, silent, non-finite, or nearly silent input', () => {
  const pcm = chord(7)
  expect(shouldExpandPeaks(pcm.subarray(0, 2000))).toBe(false)
  expect(shouldExpandPeaks(new Float32Array(sampleRate))).toBe(false)
  expect(shouldExpandPeaks(pcm.map((x) => x * 1e-8))).toBe(false)
  pcm[0] = NaN
  expect(shouldExpandPeaks(pcm)).toBe(false)
})
