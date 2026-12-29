import { create } from 'zustand'
import {
  id,
  newProject,
  newTrack,
  note,
  clamp,
  snap,
  type Project,
  type Note,
  type Track,
  type Detection,
} from './model'
import { assign } from '../music'
import type { Action } from './prefs'
export const byStart = (a: Note, b: Note) => a.start - b.start || a.pitch - b.pitch
export function reassign(t: Track, notes: Note[]) {
  if (t.percussion)
    return notes
      .map((n) => note({ ...n, string: undefined, fret: undefined, pinned: false }, t.id))
      .sort(byStart)
  return assign(notes.map((n) => note(n, t.id)).sort(byStart), t.guitar).sort(byStart)
}
export function shift<T extends Detection>(n: T, amount: number): T {
  const delta = Math.max(-n.start, amount)
  return {
    ...n,
    start: n.start + delta,
    end: n.end + delta,
    pitchBends: n.pitchBends?.map((b) => ({ ...b, time: b.time + delta })),
  }
}
// Keep the portions of sustained notes that cross a re-analysis boundary.
export function outsideRegion<T extends Detection>(notes: T[], start: number, end: number): T[] {
  const output: T[] = []
  for (const n of notes) {
    if (n.end <= start || n.start >= end) {
      output.push(n)
      continue
    }
    const before = start - n.start >= 0.01
    if (before)
      output.push({ ...n, end: start, pitchBends: n.pitchBends?.filter((b) => b.time < start) })
    if (n.end - end >= 0.01)
      output.push({
        ...n,
        ...(before && 'id' in n ? { id: id() } : {}),
        start: end,
        pitchBends: n.pitchBends?.filter((b) => b.time >= end),
      })
  }
  return output
}
export function cutProject(project: Project, start: number, end: number): Project {
  const cut = <T extends Detection>(notes: T[]) =>
    notes
      .filter((n) => n.end > start && n.start < end)
      .map((n) =>
        shift(
          {
            ...n,
            start: Math.max(n.start, start),
            end: Math.min(n.end, end),
            pitchBends: n.pitchBends?.filter((b) => b.time >= start && b.time < end),
          },
          -start,
        ),
      )
  return {
    ...project,
    tracks: project.tracks.map((t) => ({
      ...t,
      notes: cut(t.notes).map((n) => note(n, t.id)),
      raw: cut(t.raw),
    })),
  }
}
export type Session = {
  project: Project
  index: number
  selected: string[]
  history: Project[]
  future: Project[]
  clipboard: Note[]
  load: (project: Project) => void
  commit: (project: Project, index?: number, selected?: string[]) => void
  undo: () => void
  redo: () => void
  select: (ids: string[]) => void
  switchTo: (index: number) => void
  update: (change: Partial<Track>, index?: number) => void
  edit: (notes: Note[], ids?: string[]) => void
  add: (track?: Track) => void
  remove: (index: number) => void
  apply: (action: Action, time: number, step: number, strength: number) => void
}
export const useSession = create<Session>((set, get) => ({
  project: newProject(),
  index: 0,
  selected: [],
  history: [],
  future: [],
  clipboard: [],
  load: (project) =>
    set({ project, index: 0, selected: [], history: [], future: [], clipboard: [] }),
  commit: (project, index = get().index, selected = get().selected) =>
    set((s) => ({
      project,
      index,
      selected,
      history: [...s.history.slice(-59), s.project],
      future: [],
    })),
  undo: () => {
    const { history, project, index, future } = get()
    const prev = history.at(-1)
    if (prev)
      set({
        project: prev,
        history: history.slice(0, -1),
        future: [project, ...future],
        index: Math.min(index, prev.tracks.length - 1),
        selected: [],
      })
  },
  redo: () => {
    const { history, project, index, future } = get()
    if (future.length)
      set({
        project: future[0],
        history: [...history, project],
        future: future.slice(1),
        index: Math.min(index, future[0].tracks.length - 1),
        selected: [],
      })
  },
  select: (selected) => set({ selected }),
  switchTo: (index) => set({ index, selected: [] }),
  update: (change, index = get().index) => {
    const { project, commit } = get()
    const tracks = project.tracks.slice()
    const t = { ...tracks[index], ...change }
    if (change.guitar || change.notes || change.percussion !== undefined)
      t.notes = reassign(t, t.notes)
    tracks[index] = t
    commit({ ...project, tracks })
  },
  edit: (notes, ids) => {
    const { project, index, commit, selected } = get()
    const tracks = project.tracks.slice()
    const t = tracks[index]
    const old = new Map(t.notes.map((n) => [n.id, n]))
    const adjusted = notes.map((n) => {
      const prev = old.get(n.id)
      if (!prev || prev === n) return n
      const moved = n.start !== prev.start && n.pitchBends === prev.pitchBends
      return {
        ...n,
        pinned: n.pitch !== prev.pitch ? false : n.pinned,
        pitchBends: moved ? shift(prev, n.start - prev.start).pitchBends : n.pitchBends,
      }
    })
    // A dynamics or technique change cannot change any fret assignment.
    const reuse =
      adjusted.length === t.notes.length &&
      adjusted.every((n, i) => {
        const prev = t.notes[i]
        return (
          n === prev ||
          (n.id === prev.id &&
            n.start === prev.start &&
            n.end === prev.end &&
            n.pitch === prev.pitch &&
            n.string === prev.string &&
            n.fret === prev.fret &&
            n.pinned === prev.pinned)
        )
      })
    tracks[index] = {
      ...t,
      notes: reuse
        ? adjusted.map((n, i) => (n === t.notes[i] ? n : note(n, t.id)))
        : reassign(t, adjusted),
    }
    commit({ ...project, tracks }, index, ids ?? selected)
  },
  add: (track = newTrack('Дорожка ' + (get().project.tracks.length + 1))) => {
    const { project, commit } = get()
    if (project.tracks.length >= 128) throw new Error('В проекте уже 128 дорожек')
    commit({ ...project, tracks: [...project.tracks, track] }, project.tracks.length, [])
  },
  remove: (i) => {
    const { project, commit, index } = get()
    if (project.tracks.length < 2) return
    const tracks = project.tracks.filter((_, k) => k !== i)
    commit({ ...project, tracks }, Math.min(index > i ? index - 1 : index, tracks.length - 1), [])
  },
  apply: (action, time, step, strength) => {
    const { project, index, selected, edit, select, clipboard } = get()
    const { notes } = project.tracks[index],
      ids = new Set(selected)
    const chosen = notes.filter((n) => ids.has(n.id))
    if (action === 'all') return select(notes.map((n) => n.id))
    if (action === 'quantize') {
      if (!step) return
      return edit(
        notes.map((n) =>
          !ids.size || ids.has(n.id) ? shift(n, snap(n.start, step, strength) - n.start) : n,
        ),
      )
    }
    if (action === 'copy' || action === 'cut') set({ clipboard: chosen })
    if (action === 'paste' || action === 'duplicate') {
      const source = action === 'paste' ? clipboard : chosen
      if (!source.length) return
      const start = source.reduce((t, n) => Math.min(t, n.start), Infinity)
      const dest =
        action === 'paste' ? snap(time, step) : source.reduce((t, n) => Math.max(t, n.end), 0)
      const added = source.map((n) => ({ ...shift(n, dest - start), id: id(), pinned: false }))
      return edit(
        [...notes, ...added],
        added.map((n) => n.id),
      )
    }
    if (!chosen.length) return
    if (action === 'remove' || action === 'cut')
      return edit(
        notes.filter((n) => !ids.has(n.id)),
        [],
      )
    const change = (
      { up: 1, down: -1, octaveUp: 12, octaveDown: -12 } as Partial<Record<Action, number>>
    )[action]
    const bar = (60 * project.meter) / project.bpm
    const delta = (
      { left: -(step || 0.01), right: step || 0.01, jumpLeft: -bar, jumpRight: bar } as Partial<
        Record<Action, number>
      >
    )[action]
    if (change || delta)
      edit(
        notes.map((n) =>
          !ids.has(n.id)
            ? n
            : change
              ? { ...n, pitch: clamp(n.pitch + change, 0, 127) }
              : shift(n, delta!),
        ),
      )
  },
}))
