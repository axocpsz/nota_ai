import { Channel, invoke } from '@tauri-apps/api/core'
import type { Prefs } from '../core/prefs'
import { newTrack, id, type Track } from '../core/model'
import { decode, dispose, wav, type Clip, type Clips } from './audio'
import { tunings } from '../music'
export type ModelId = 'htdemucs' | 'htdemucs_6s'
export type EngineAction = 'list' | 'download' | 'delete' | 'verify' | 'separate'
export type ModelInfo = {
  id: ModelId
  name: string
  size: number
  downloaded: number
  installed: boolean
  sha256: string
  url: string
  license: string
  sources: string[]
}
export type EngineProgress = { stage: string; fraction: number; device?: string }
type Result = { models?: ModelInfo[]; device?: string; stems?: { name: string }[] }
export const instruments: Record<string, string> = {
  vocals: 'Вокал',
  bass: 'Бас',
  drums: 'Ударные',
  guitar: 'Гитара',
  piano: 'Фортепиано',
  other: 'Прочие',
}
const programs: Record<string, number> = { vocals: 53, bass: 33, guitar: 27, piano: 0, other: 80 }
const block = 4 * 1024 * 1024
export const available = () => invoke<boolean>('engine_available')
export const cancelEngine = () => invoke<void>('engine_cancel')
export type StemGroup = { tracks: Track[]; clips: Clips }
export async function engine(
  action: EngineAction,
  prefs: Prefs,
  report: (p: EngineProgress) => void,
  signal: AbortSignal,
  clip?: Clip,
) {
  const model = prefs.separation
  const profile = prefs.performance === 'eco' ? 'economy' : prefs.performance
  const stopped = () => void cancelEngine().catch(() => {})
  signal.addEventListener('abort', stopped, { once: true })
  const tracks: Track[] = []
  const clips: Clips = new Map()
  try {
    signal.throwIfAborted()
    if (action === 'separate') {
      if (!clip) throw new Error('Выберите исходную запись')
      const duration = clip.buffer.duration
      const expected = duration * 44100 * 2 * 4
      const count = model === 'htdemucs' ? 4 : 6
      if (expected > prefs.maxMB * 1024 ** 2 || expected * count > prefs.ramMb * 1024 ** 2 * 0.65)
        throw new Error(
          'Выходные дорожки превышают лимит памяти. Обрежьте запись при импорте или измените лимит.',
        )
      report({ stage: 'input', fraction: 0 })
      const file = wav(clip.buffer)
      await invoke('engine_prepare', { size: file.size })
      for (let i = 0; i < file.size; i += block) {
        signal.throwIfAborted()
        const data = new Uint8Array(await file.slice(i, i + block).arrayBuffer())
        await invoke('engine_append', data)
        report({ stage: 'input', fraction: Math.min(1, (i + block) / file.size) })
      }
    }
    signal.throwIfAborted()
    const progress = new Channel<EngineProgress>()
    progress.onmessage = (event) => {
      if (!signal.aborted) report(event)
    }
    const result = await invoke<Result>('engine_run', {
      action,
      model,
      device: prefs.device,
      profile,
      ramMb: prefs.ramMb,
      vramMb: prefs.vramMb,
      progress,
    })
    signal.throwIfAborted()
    if (action === 'separate') {
      const stems = result.stems
      if (!stems?.length) throw new Error('Модуль не вернул дорожки')
      for (const { name } of stems) {
        if (!Object.hasOwn(instruments, name)) throw new Error('Неизвестный тип дорожки')
        const parts: BlobPart[] = []
        let offset = 0
        while (true) {
          signal.throwIfAborted()
          const data = await invoke<ArrayBuffer>('engine_read', { name, offset })
          if (!data.byteLength) break
          offset += data.byteLength
          if (offset > prefs.maxMB * 1024 ** 2) throw new Error('Превышен размер WAV')
          parts.push(data)
        }
        const t = newTrack(instruments[name])
        t.audioId = id()
        t.program = programs[name] ?? 0
        t.volume = 1
        t.percussion = name === 'drums'
        if (name === 'bass') t.guitar.tuning = tunings['Бас 4 · E Standard']
        const stem = await decode(
          new File(parts, t.name + '.wav', { type: 'audio/wav' }),
          prefs.maxMB,
        )
        clips.set(t.audioId, stem)
        tracks.push(t)
        report({ stage: 'import', fraction: tracks.length / stems.length, device: result.device })
      }
    }
    signal.throwIfAborted()
    return { models: result.models ?? [], tracks, clips, device: result.device }
  } catch (e) {
    dispose(clips)
    throw e
  } finally {
    signal.removeEventListener('abort', stopped)
    if (action === 'separate') await invoke('engine_clear').catch(() => undefined)
  }
}
