import {
  copyWindow,
  pianoWindow,
  type AnalysisOptions,
  type Detection,
  type InputMessage,
  type OutputMessage,
} from './windows'

export type { AnalysisOptions, Detection } from './windows'

// The worker requests only the next overlapping window. The caller retains
// ownership of the audio even on cancellation, and no full PCM copy is made.
export async function transcribe(
  samples: Float32Array,
  options: AnalysisOptions,
  progress: (fraction: number) => void,
  signal: AbortSignal,
  piano?: ArrayBuffer,
): Promise<Detection[]> {
  signal.throwIfAborted()
  if (!samples.length) throw new Error('Для анализа выберите непустой фрагмент')
  if (
    !Number.isFinite(options.threshold) ||
    options.threshold < 0 ||
    options.threshold > 1 ||
    !Number.isFinite(options.minDuration) ||
    options.minDuration < 0
  ) {
    throw new Error('Проверьте порог уверенности и минимальную длительность')
  }
  if (options.mode === 'drums') throw new Error('Basic Pitch не поддерживает распознавание ударных')
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  let abort = () => {}
  try {
    return await new Promise<Detection[]>((resolve, reject) => {
      abort = () => reject(signal.reason ?? new DOMException('Анализ отменён', 'AbortError'))
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = (event) =>
        reject(new Error(event.message || 'Не удалось запустить анализатор'))
      worker.onmessageerror = () => reject(new Error('Ошибка обмена с анализатором'))
      worker.onmessage = ({ data }: MessageEvent<OutputMessage>) => {
        try {
          if (data.type === 'error') {
            reject(new Error(data.message))
          } else if (data.type === 'complete') {
            progress(1)
            resolve(data.notes)
          } else {
            if (data.offset > 0) progress(data.offset / samples.length)
            const block = (piano ? pianoWindow : copyWindow)(samples, data.offset)
            worker.postMessage({ type: 'block', block } satisfies InputMessage, [block.buffer])
          }
        } catch (error) {
          reject(error)
        }
      }
      progress(0)
      worker.postMessage(
        { type: 'init', options, length: samples.length, piano } satisfies InputMessage,
        piano ? [piano] : [],
      )
    })
  } finally {
    signal.removeEventListener('abort', abort)
    worker.terminate()
  }
}
