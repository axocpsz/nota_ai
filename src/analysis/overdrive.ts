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
