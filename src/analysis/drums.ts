import { clamp, type Detection } from '../core/model'

// Isolated drum stem, mono PCM. GM 36 = kick, 38 = snare, 42 = closed hi-hat.
// Null confidence deliberately distinguishes a rule-based hit from a neural score.
const rate = 22050
const hop = 110
const fftSize = 1024
const bins = fftSize / 2

// One short-time spectrum per transient, not per input sample. Reuse scratch
// buffers for the whole recording, including when a batch boundary crosses a hit.
function classifier() {
  const real = new Float64Array(fftSize)
  const imag = new Float64Array(fftSize)
  const window = Float64Array.from(
    { length: fftSize },
    (_, i) => Math.sin((Math.PI * (i + 0.5)) / fftSize) ** 2,
  )
  const wr = Float64Array.from({ length: bins }, (_, i) => Math.cos((2 * Math.PI * i) / fftSize))
  const wi = Float64Array.from({ length: bins }, (_, i) => -Math.sin((2 * Math.PI * i) / fftSize))
  return (samples: Float32Array, onset: number) => {
    const start = onset - 2 * hop
    imag.fill(0)
    for (let i = 0, reversed = 0; i < fftSize; i++) {
      real[reversed] = (samples[start + i] ?? 0) * window[i]
      let mask = bins
      while (mask > 0 && reversed & mask) {
        reversed ^= mask
        mask >>= 1
      }
      reversed |= mask
    }
    for (let half = 1; half < fftSize; half *= 2) {
      for (let pos = 0; pos < fftSize; pos += 2 * half) {
        for (let i = 0; i < half; i++) {
          const a = pos + i,
            b = a + half,
            k = (i * bins) / half
          const x = real[b] * wr[k] - imag[b] * wi[k]
          const y = real[b] * wi[k] + imag[b] * wr[k]
          real[b] = real[a] - x
          imag[b] = imag[a] - y
          real[a] += x
          imag[a] += y
        }
      }
    }
    let low = 0,
      body = 0,
      mid = 0,
      high = 0
    for (let i = 1; i < bins; i++) {
      const hz = (i * rate) / fftSize
      const power = real[i] ** 2 + imag[i] ** 2
      if (hz < 145) low += power
      else if (hz < 500) body += power
      else if (hz < 4500) mid += power
      else high += power
    }
    const total = low + body + mid + high
    if (total < 1e-10) return []
    const kick = low > 0.22 * total && low > body * 1.1
    const hats = high > 3.1 * (mid + body) && high > 0.04 * total
    const hits: number[] = []
    if (kick) hits.push(36)
    if (hats) hits.push(42)
    if (!hats && (!kick || (mid > 0.17 * total && high > 0.08 * total))) hits.push(38)
    return hits
  }
}

export async function drums(
  samples: Float32Array,
  threshold: number,
  progress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<Detection[]> {
  signal.throwIfAborted()
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
    throw new Error('Проверьте порог обнаружения ударов')
  if (!samples.length) throw new Error('Для анализа выберите непустой фрагмент')
  progress(0)
  const classify = classifier()
  const notes: Detection[] = []
  const seconds = samples.length / rate
  const frames = Math.ceil(samples.length / hop)
  // 5 ms RMS envelope with adaptive fast release. A separate amplitude
  // gate controls soft attacks (roughly -65 to -23 dBFS).
  const gate = 10 ** ((-65 + 42 * threshold) / 20)
  let background = 0,
    previous = 0,
    previousHit = -Infinity
  const batch = 1024
  for (let f = 0; f < frames; f++) {
    if (f % batch === 0) {
      if (f) progress(f / frames)
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    const start = f * hop
    let energy = 0,
      peak = 0
    for (let i = start; i < Math.min(start + hop, samples.length); i++) {
      const x = samples[i]
      energy += x * x
      peak = Math.max(peak, Math.abs(x))
    }
    if (!Number.isFinite(energy)) throw new Error('В аудиоданных обнаружены повреждённые отсчёты')
    const rms = Math.sqrt(energy / hop)
    const attack =
      rms > gate &&
      rms > (1.45 + threshold) * background &&
      rms > (1.12 + 0.4 * threshold) * previous
    if (attack && f - previousHit >= 9 && seconds - start / rate >= 0.01) {
      const pitches = classify(samples, start)
      if (pitches.length) {
        // Locate the edge inside the analysis block, and measure its attack
        // over ~20 ms rather than scaling a possibly truncated first frame.
        let edge = start
        while (edge < start + hop && Math.abs(samples[edge]) < 0.12 * peak) edge++
        for (let i = start + hop; i < Math.min(start + 4 * hop, samples.length); i++)
          peak = Math.max(peak, Math.abs(samples[i]))
        for (const pitch of pitches) {
          notes.push({
            pitch,
            start: edge / rate,
            end: Math.min(seconds, edge / rate + (pitch === 42 ? 0.035 : 0.045)),
            velocity: clamp(Math.round(127 * Math.sqrt(peak)), 1, 127),
            confidence: null,
          })
        }
        previousHit = f
      }
    }
    previous = rms
    background += (rms - background) * (rms > background ? 0.5 : 0.16)
  }
  signal.throwIfAborted()
  progress(1)
  return notes
}
