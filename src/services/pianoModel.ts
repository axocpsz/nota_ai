import { invoke } from '@tauri-apps/api/core'
import { desktop } from './files'
export const pianoHash = '0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e'
export const pianoSize = 154214202

// The browser preview can use an explicitly selected local file for this session.
// Desktop reads only the pinned file in the user's configured models directory.
let local: File | undefined
export async function pianoAvailable() {
  return desktop ? invoke<boolean>('piano_available') : !!local
}

async function verified(file: File) {
  if (file.size !== pianoSize) throw new Error('Неверный размер модели Piano CRNN')
  const bytes = await file.arrayBuffer()
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  if (hash !== pianoHash) throw new Error('Контрольная сумма Piano CRNN не совпадает')
  return bytes
}

export async function selectPianoFile(file: File) {
  await verified(file)
  local = file
}
export async function readPiano() {
  if (desktop) return invoke<ArrayBuffer>('read_piano')
  if (!local) throw new Error('Выберите файл Piano CRNN во вкладке «Модели»')
  return verified(local)
}
