// Expand soft-saturated peaks on the analysis copy only. Not a reconstruction
// of missing samples. The bounded inverse remains finite at the measured peak.
export function expandPeaks(samples: Float32Array) {
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  if (peak < 1e-5) return
  const factor = 0.999
  const gain = peak / Math.atanh(factor)
  for (let i = 0; i < samples.length; i++)
    samples[i] = gain * Math.atanh((factor * samples[i]) / peak)
}

// Conservative hint for an isolated electric-guitar clip at 22,050 Hz. Soft
// saturation crowds the waveform near its peaks, but a single driven string
// can do that too. Require irregular cycles in several saturated frames.
// Use a global peak because expandPeaks also uses a single curve per clip.
export function shouldExpandPeaks(samples: Float32Array): boolean {
  const size = 2205 // 100 ms
  const frames = Math.floor(samples.length / size)
  if (frames < 2) return false
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
  if (!Number.isFinite(peak) || peak < 1e-5) return false

  let saturated = 0
  let irregular = 0
  let loud = 0
  // Bound the detailed scan for long files. A missed attack leaves the input alone.
  const count = Math.min(256, frames)
  for (let frame = 0; frame < count; frame++) {
    const start = Math.round((frame * (frames - 1)) / (count - 1)) * size
    let close = 0,
      flat = 0,
      energy = 0
    let rising = false,
      previous = -1,
      cycles = 0,
      sum = 0,
      sumSquares = 0
    for (let i = start; i < start + size; i++) {
      const x = samples[i] / peak
      const magnitude = Math.abs(x)
      energy += x * x
      if (magnitude > 0.98) close++
      if (magnitude > 0.99999) flat++
      // Hysteresis keeps low-level noise from splitting cycles.
      if (x < -0.27) rising = true
      else if (rising && x > 0.27) {
        rising = false
        if (previous !== -1) {
          const period = i - previous
          sum += period
          sumSquares += period * period
          cycles++
        }
        previous = i
      }
    }
    if (energy > size * 0.25) loud++
    if (close < size * 0.07) continue
    // Hard clipping creates flat plateaus that a smooth inverse cannot undo.
    if (flat > close * 0.5) return false
    saturated++
    // Coefficient of variation of the periods above 20%.
    if (cycles >= 6 && cycles * sumSquares > 1.04 * sum * sum) irregular++
  }
  return saturated >= 2 && saturated * 3 >= loud && irregular >= 0.8 * saturated
}
