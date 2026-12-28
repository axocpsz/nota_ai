import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { newProject, note } from '../src/core/model'
import {
  pack,
  unpack,
  autosave,
  forget,
  recover,
  recent,
  validateProject,
} from '../src/services/projects'
function fixture() {
  const p = newProject('Проект №1')
  const t = p.tracks[0]
  t.audioId = 'take-1'
  t.raw.push({ pitch: 69, start: 0, end: 1, velocity: 111, confidence: 0.72 })
  t.notes.push(note({ ...t.raw[0], pitch: 70 }, t.id))
  return { p, t, files: new Map([[t.audioId, new File(['abc'], 'Пример.wav')]]) }
}
describe('project files', () => {
  it('round trips original audio, raw detections and edits', async () => {
    const { p, files } = fixture()
    const result = await unpack(pack(p, files))
    expect(result.project).toEqual(p)
    expect(await result.files.get('take-1')?.text()).toBe('abc')
    expect(result.files.get('take-1')?.name).toBe('Пример.wav')
  })
  it('rejects bad data, duplicate ids and missing audio', async () => {
    const { p, t, files } = fixture()
    await expect(unpack(pack(p, files).slice(0, -1))).rejects.toThrow()
    await expect(unpack(new Blob())).rejects.toThrow()
    await expect(unpack(pack(p, new Map()))).rejects.toThrow()
    expect(() => validateProject({ ...p, tracks: [t, t] })).toThrow()
    t.notes[0].pitch = NaN
    expect(() => validateProject(p)).toThrow()
  })
  it('recovers the latest snapshot without changing the source', async () => {
    const { p, t, files } = fixture()
    await autosave(p, files)
    t.notes[0].velocity = 53
    await autosave(p, files)
    const result = await recover(p.id)
    expect(result.project).toEqual(p)
    expect(await result.files.get('take-1')?.text()).toBe('abc')
    expect((await recent())[0].id).toBe(p.id)
    t.audioId = undefined
    await autosave(p, files)
    expect((await recover(p.id)).files.size).toBe(0)
    await forget(p.id)
    expect(await recent()).toEqual([])
  })
})
