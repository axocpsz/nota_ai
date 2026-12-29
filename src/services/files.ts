import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open, save } from '@tauri-apps/plugin-dialog'
import { readFile, stat } from '@tauri-apps/plugin-fs'
export const desktop = isTauri()
export const audioTypes = ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac', 'aiff', 'aif']
export const extensions = [...audioTypes, 'nota']
export type LocationInfo = { path: string | null; usedBytes: number; freeBytes: number | null }
export type StorageInfo = Record<'models' | 'projects' | 'cache', LocationInfo>
export const info = () => invoke<StorageInfo>('storage_info')
export const chooseStorage = (kind: keyof StorageInfo) =>
  invoke<StorageInfo>('choose_storage', { kind })
export const clearCache = () => invoke<StorageInfo>('clear_cache')
export async function fullScreen() {
  if (desktop) {
    const win = getCurrentWindow()
    return win.setFullscreen(!(await win.isFullscreen()))
  }
  return document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen()
}
const block = 4 * 1024 * 1024
// Keep individual IPC responses and ArrayBuffers small even for multi-gigabyte sessions.
export async function readProject(
  name: string,
  size: number,
  read: (offset: number) => Promise<ArrayBuffer>,
) {
  if (!Number.isSafeInteger(size) || size < 9) throw new Error('Неверный размер проекта')
  const parts: Blob[] = []
  for (let offset = 0; offset < size; offset += block) {
    const data = await read(offset)
    if (data.byteLength !== Math.min(size - offset, block))
      throw new Error('Проект изменился во время чтения')
    if (!offset && new TextDecoder().decode(data.slice(0, 5)) !== 'NOTA1')
      throw new Error('Неизвестный формат проекта')
    parts.push(new Blob([data]))
  }
  return new File(parts, name)
}
export async function openFile(onlyAudio = false, maxMB = 1024): Promise<File | null> {
  const types = onlyAudio ? audioTypes : extensions
  if (desktop) {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: 'Nota', extensions: types }],
    })
    if (!path) return null
    const name = path.split(/[\\/]/).pop()!
    const { size, mtime } = await stat(path)
    if (name.toLowerCase().endsWith('.nota')) {
      const modified = mtime?.getTime() ?? null
      return readProject(name, size, (offset) =>
        invoke<ArrayBuffer>('read_project_chunk', { path, offset, size, modified }),
      )
    }
    if (size > maxMB * 1024 ** 2) throw new Error('Файл превышает лимит памяти')
    return new File([new Uint8Array(await readFile(path))], name)
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = types.map((t) => '.' + t).join(',')
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}
export async function saveFile(
  data: Blob,
  filename: string,
  previous?: string,
): Promise<string | undefined> {
  const safe = filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
  if (desktop) {
    const ext = safe.split('.').pop()!
    const dir = (await info().catch(() => null))?.projects.path
    const path =
      previous ||
      (await save({
        defaultPath: dir ? dir + '\\' + safe : safe,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      }))
    if (!path) return
    const token = await invoke<string>('begin_project_save', { path, size: data.size })
    try {
      for (let offset = 0; offset < data.size; offset += block) {
        const chunk = new Uint8Array(await data.slice(offset, offset + block).arrayBuffer())
        await invoke('write_project_chunk', chunk, { headers: { token } })
      }
      await invoke('finish_project_save', { token })
    } catch (error) {
      await invoke('abort_project_save', { token }).catch(() => undefined)
      throw error
    }
    return path
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = safe
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  return safe
}
export const bytes = (value: number | null) =>
  value === null
    ? '—'
    : value < 1024 ** 2
      ? (value / 1024).toFixed(1) + ' КБ'
      : value < 1024 ** 3
        ? (value / 1024 ** 2).toFixed(1) + ' МБ'
        : (value / 1024 ** 3).toFixed(2) + ' ГБ'
