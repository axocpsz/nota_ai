import { invoke } from '@tauri-apps/api/core'
import { transcribe, type AnalysisOptions, type Detection } from '../analysis'
import { prepare, type Clip } from './audio'
import { desktop } from './files'
export const recognitionDefaults = {
  mode: 'auto',
  threshold: 0.4,
  minDuration: 0.07,
  minHz: 27,
  maxHz: 4200,
  normalize: true,
  denoise: false,
}
export type Recognition = typeof recognitionDefaults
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
  options: Recognition,
  cache: boolean,
  report: (value: number, stage: string) => void,
  signal: AbortSignal,
) {
  report(0, 'Подготовка сигнала')
  const samples = await prepare(clip.buffer, start, end, options.normalize, options.denoise)
  signal.throwIfAborted()
  const key = desktop && cache ? await getKey(samples, options) : ''
  if (key) {
    try {
      const value = await invoke<string | null>('read_cache', { key })
      if (value) {
        const notes: Detection[] = JSON.parse(value)
        if (
          Array.isArray(notes) &&
          notes.every(
            (n) =>
              n &&
              Number.isInteger(n.pitch) &&
              n.pitch >= 0 &&
              n.pitch <= 127 &&
              Number.isFinite(n.start) &&
              n.start >= 0 &&
              n.end > n.start &&
              n.end <= samples.length / 22050 + 0.01 &&
              Number.isFinite(n.velocity) &&
              Number.isFinite(n.confidence),
          )
        )
          return notes
      }
    } catch {
      /* An unavailable cache must not prevent inference. */
    }
  }
  const notes = await transcribe(samples, options, (v) => report(v, 'Распознавание нот'), signal)
  if (key && !signal.aborted)
    await invoke('write_cache', { key, value: JSON.stringify(notes) }).catch(() => undefined)
  return notes
}
