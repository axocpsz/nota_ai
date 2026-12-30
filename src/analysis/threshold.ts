import { clamp } from '../core/model'

// Contrast between quieter and louder peaks, independent of recording gain.
// Do not let leading/trailing silence drive the suggestion. These bounds are
// a UI heuristic, not a calibrated probability or a model quality estimate.
export function automaticThreshold(
  peaks: Float32Array,
  duration: number,
  start: number,
  end: number,
) {
  if (!peaks.length || duration <= 0 || start >= end) return 0.4
  const sorted = peaks
    .slice(
      Math.floor((Math.max(0, start) * peaks.length) / duration),
      Math.ceil((end * peaks.length) / duration),
    )
    .sort()
  const peak = sorted.at(-1) ?? 0
  if (peak < 0.0001) return 0.4
  const first = sorted.findIndex((v) => v >= peak * 0.01)
  if (first < 0 || sorted.length - first < 8) return 0.4
  const level = (p: number) => sorted[first + Math.floor((sorted.length - first) * p)]
  const contrast = 20 * Math.log10(level(0.9) / level(0.2))
  return clamp(Math.round(44 - contrast * 0.5), 32, 44) / 100
}
