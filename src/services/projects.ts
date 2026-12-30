import { z } from 'zod'
import { note, type Project } from '../core/model'
const midi = z.int().min(0).max(127)
const unit = z.number().min(0).max(1)
const seconds = z.number().min(0).max(86400)
const identifier = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/)
export const detection = z.object({
  pitch: midi,
  start: seconds,
  end: seconds,
  velocity: midi.min(1),
  confidence: unit.nullable(),
  technique: z.string().max(80).optional(),
  tentative: z.boolean().optional(),
  pitchBends: z
    .array(z.object({ time: seconds, semitones: z.number().min(-24).max(24) }))
    .max(100000)
    .optional(),
})
const validTime = (n: { start: number; end: number }) => n.end > n.start
const schema = z.object({
  version: z.literal(1),
  id: identifier,
  title: z.string().max(300),
  bpm: z.number().min(20).max(400),
  beatType: z.union([z.literal(4), z.literal(8)]).optional(),
  meter: z.int().min(1).max(16),
  key: z.string().max(32),
  tracks: z
    .array(
      z.object({
        id: identifier,
        name: z.string().max(300),
        program: midi,
        staffMode: z.enum(['grand', 'treble', 'bass']).optional(),
        splitPitch: midi.optional(),
        percussion: z.boolean().optional(),
        mute: z.boolean(),
        solo: z.boolean(),
        volume: unit,
        pan: z.number().min(-1).max(1),
        audioId: identifier.optional(),
        guitar: z.object({
          tuning: z.array(midi).min(4).max(8),
          frets: z.int().min(1).max(36),
          capo: z.int().min(0).max(24),
          stretch: z.int().min(0).max(24),
          position: z.int().min(0).max(36),
          preferOpen: z.boolean(),
        }),
        notes: z
          .array(
            detection
              .extend({
                id: identifier,
                string: z.int().min(1).max(8).optional(),
                fret: z.int().min(0).max(36).optional(),
                staff: z.union([z.literal(1), z.literal(2)]).optional(),
                pinned: z.boolean().optional(),
              })
              .refine(validTime),
          )
          .max(500000),
        raw: z.array(detection.refine(validTime)).max(500000),
      }),
    )
    .min(1)
    .max(128),
})
export function validateProject(value: unknown): Project {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new Error('Файл проекта повреждён или версия не поддерживается')
  const ids = new Set<string>()
  function unique(id: string) {
    if (ids.has(id)) throw new Error('Повторяющийся идентификатор проекта')
    ids.add(id)
  }
  return {
    ...parsed.data,
    tracks: parsed.data.tracks.map((track) => {
      unique(track.id)
      return {
        ...track,
        notes: track.notes.map((n) => {
          unique(n.id)
          return note(n, track.id)
        }),
      }
    }),
  }
}
export type Sources = Map<string, File>
export function pack(project: Project, files: Sources) {
  validateProject(project)
  if (project.tracks.some((t) => t.audioId && !files.has(t.audioId)))
    throw new Error('В проекте отсутствует исходная запись')
  const audio = [...files].filter(([key]) => project.tracks.some((t) => t.audioId === key))
  const header = new TextEncoder().encode(
    JSON.stringify({
      project,
      files: audio.map(([id, file]) => ({ id, name: file.name, size: file.size })),
    }),
  )
  if (header.length > 128 * 1024 ** 2) throw new Error('Слишком много нот в проекте')
  const length = new DataView(new ArrayBuffer(4))
  length.setUint32(0, header.length, true)
  return new Blob(['NOTA1', length, header, ...audio.map(([, file]) => file)], {
    type: 'application/octet-stream',
  })
}
export async function unpack(blob: Blob) {
  const head = await blob.slice(0, 9).arrayBuffer()
  if (head.byteLength !== 9 || new TextDecoder().decode(head.slice(0, 5)) !== 'NOTA1')
    throw new Error('Неизвестный формат проекта')
  let offset = 9 + new DataView(head).getUint32(5, true)
  if (offset > blob.size || offset > 128 * 1024 ** 2 + 9) throw new Error('Неверный размер проекта')
  const data = JSON.parse(await blob.slice(9, offset).text())
  const project = validateProject(data.project)
  const rows = z
    .array(z.object({ id: identifier, name: z.string().max(512), size: z.int().positive() }))
    .max(128)
    .parse(data.files)
  const files: Sources = new Map()
  for (const { id, name, size } of rows) {
    if (offset + size > blob.size || files.has(id)) throw new Error('Повреждены дорожки проекта')
    files.set(id, new File([blob.slice(offset, offset + size)], name))
    offset += size
  }
  if (offset !== blob.size || project.tracks.some((t) => t.audioId && !files.has(t.audioId)))
    throw new Error('Не хватает аудиоданных проекта')
  return { project, files }
}
export type Recent = { id: string; title: string; modified: number; count: number; tracks: number }
let connection: Promise<IDBDatabase> | undefined
function database() {
  return (connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('nota-studio', 1)
    request.onupgradeneeded = () => {
      for (const name of ['projects', 'recent', 'audio']) request.result.createObjectStore(name)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }))
}
function result<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Автосохранение недоступно'))
  })
}
export async function recent(): Promise<Recent[]> {
  const db = await database()
  return (await result<Recent[]>(db.transaction('recent').objectStore('recent').getAll())).sort(
    (a, b) => b.modified - a.modified,
  )
}
export async function autosave(project: Project, files: Sources) {
  validateProject(project)
  if (project.tracks.some((t) => t.audioId && !files.has(t.audioId)))
    throw new Error('Нет исходной записи для восстановления')
  const db = await database()
  const tx = db.transaction(['projects', 'recent', 'audio'], 'readwrite')
  const saved = done(tx)
  const { id, title, tracks } = project
  const audio = tx.objectStore('audio')
  const keys = await result(audio.getAllKeys(IDBKeyRange.bound([id], [id, []])))
  const active = new Set(tracks.map((t) => t.audioId).filter((a): a is string => !!a))
  for (const key of keys) {
    const item = (key as string[])[1]
    if (!active.has(item)) audio.delete(key)
    else active.delete(item)
  }
  for (const key of active) {
    const file = files.get(key)
    if (file) audio.put(file, [id, key])
  }
  tx.objectStore('projects').put(project, id)
  tx.objectStore('recent').put(
    {
      id,
      title,
      tracks: tracks.length,
      modified: Date.now(),
      count: tracks.reduce((n, t) => n + t.notes.length, 0),
    },
    id,
  )
  await saved
}
export async function recover(id: string) {
  const db = await database()
  const tx = db.transaction(['projects', 'audio'])
  const project = validateProject(await result(tx.objectStore('projects').get(id)))
  const files: Sources = new Map()
  await Promise.all(
    project.tracks.map(async (t) => {
      if (t.audioId) {
        const file = await result(tx.objectStore('audio').get([id, t.audioId]))
        if (!file) throw new Error('Не удалось восстановить аудио')
        files.set(t.audioId, file)
      }
    }),
  )
  return { project, files }
}
export async function forget(id: string) {
  const db = await database()
  const tx = db.transaction(['projects', 'recent', 'audio'], 'readwrite')
  tx.objectStore('projects').delete(id)
  tx.objectStore('recent').delete(id)
  tx.objectStore('audio').delete(IDBKeyRange.bound([id], [id, []]))
  await done(tx)
}
