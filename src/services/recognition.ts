import { pianoHash, readPiano } from './pianoModel'
import { pianoRate, sampleRate } from '../analysis/windows'
import { automaticThreshold } from '../analysis/threshold'
import { invoke } from '@tauri-apps/api/core'
import { transcribe, type AnalysisOptions, type Detection } from '../analysis'
import type { Mode } from '../core/model'
import { prepare, type Clip } from './audio'
import { expandPeaks, shouldExpandPeaks } from '../analysis/overdrive'
import { detection } from './projects'
import { desktop } from './files'
export const recognitionDefaults = {
  mode: 'auto' as Mode,
  hasPiano: false,
  preferPiano: true,
  thresholdMode: 'auto' as 'auto' | 'manual',
  threshold: 0.4,
  attack: 0.4,
  minDuration: 0.07,
  minHz: 27,
  maxHz: 4200,
  normalize: true,
  denoise: false,
  overdrive: 'off' as 'off' | 'auto' | 'on',
}
export type Recognition = typeof recognitionDefaults
export function usesPiano(settings: Recognition) {
  return (
    settings.hasPiano &&
    settings.preferPiano &&
    (settings.mode === 'auto' || settings.mode === 'piano')
  )
}
async function getKey(samples: Float32Array, options: AnalysisOptions) {
  const bytes = await crypto.subtle.digest('SHA-256', samples.buffer as ArrayBuffer)
  const info = new TextEncoder().encode(
    'nota-onset-v1' + JSON.stringify(options) + Array.from(new Uint8Array(bytes)).join(','),
  )
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', info)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}
export async function recognize(
  clip: Clip,
  start: number,
  end: number,
  settings: Recognition,
  cache: boolean,
  report: (value: number, stage: string) => void,
  signal: AbortSignal,
) {
  const { thresholdMode, attack, hasPiano, preferPiano, ...params } = settings
  const piano = usesPiano(settings)
  const rate = piano ? pianoRate : sampleRate
  const options = {
    ...params,
    model: piano ? pianoHash : undefined,
    threshold:
      params.mode === 'drums'
        ? attack
        : thresholdMode === 'auto'
          ? automaticThreshold(clip.peaks, clip.buffer.duration, start, end)
          : params.threshold,
  }
  report(0, 'Подготовка сигнала')
  const samples = await prepare(clip.buffer, start, end, options.normalize, options.denoise, rate)
  signal.throwIfAborted()
  if (options.mode === 'drums') {
    const { drums } = await import('../analysis/drums')
    return drums(samples, options.threshold, (v) => report(v, 'Поиск ударов'), signal)
  }
  const compensate =
    options.mode === 'electric' &&
    (options.overdrive === 'on' || (options.overdrive === 'auto' && shouldExpandPeaks(samples)))
  if (compensate) expandPeaks(samples)
  const stage = compensate ? 'Распознавание с компенсацией перегруза' : 'Распознавание нот'
  const key = desktop && cache ? await getKey(samples, options) : ''
  if (key) {
    try {
      const value = await invoke<string | null>('read_cache', { key })
      if (value) {
        const parsed = detection.array().max(500000).safeParse(JSON.parse(value))
        if (
          parsed.success &&
          parsed.data.every(
            (n) =>
              n.confidence !== null && n.end > n.start && n.end <= samples.length / rate + 0.01,
          )
        )
          return parsed.data as Detection[]
      }
    } catch {
      /* An unavailable cache must not prevent inference. */
    }
  }
  if (piano) report(0, 'Проверка Piano CRNN')
  const weights = piano ? await readPiano() : undefined
  signal.throwIfAborted()
  const notes = await transcribe(samples, options, (v) => report(v, stage), signal, weights)
  if (key && !signal.aborted)
    await invoke('write_cache', { key, value: JSON.stringify(notes) }).catch(() => undefined)
  return notes
}
