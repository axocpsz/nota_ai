import { describe, expect, it } from 'vitest'
import { newProject, note } from '../src/core/model'
import { useSession, cutProject, reassign } from '../src/core/session'
import { validateProject } from '../src/services/projects'
function setup() {
  const p = newProject()
  const t = p.tracks[0]
  t.notes = [0, 2].map((start) =>
    note(
      {
        start,
        pitch: 64,
        end: start + 1,
        velocity: 85,
        confidence: 0.57,
        pitchBends: [{ time: start + 0.3, semitones: 0.5 }],
      },
      t.id,
    ),
  )
  const store = useSession.getState
  store().load(p)
  store().select([t.notes[0].id])
  return { store, t, p }
}
describe('synchronized note edits', () => {
  it('preserves other events and natural timing on velocity change', () => {
    const { store, t } = setup()
    store().edit([{ ...t.notes[0], velocity: 120 }, t.notes[1]])
    expect(store().project.tracks[0].notes[1]).toBe(t.notes[1])
    store().undo()
    expect(store().project.tracks[0].notes[0].velocity).toBe(85)
    store().redo()
    expect(store().project.tracks[0].notes[0].velocity).toBe(120)
  })
  it('moves and clips pitch curves, bounding all edits to the project schema', () => {
    const { store, t } = setup()
    store().apply('right', 0, 0.25, 100)
    expect(store().project.tracks[0].notes[0].pitchBends?.[0].time).toBeCloseTo(0.55)
    store().edit([{ ...t.notes[0], end: 0.15 }])
    expect(store().project.tracks[0].notes[0].pitchBends).toEqual([{ time: 0.15, semitones: 0.25 }])
    store().edit([{ ...t.notes[0], start: 86399, end: 86402 }])
    expect(validateProject(store().project).tracks[0].notes[0].end).toBe(86400)
  })
  it('clips sustained notes in a selection without changing the source', () => {
    const { p } = setup()
    const n = cutProject(p, 0.2, 0.6).tracks[0].notes[0]
    expect(n.start).toBe(0)
    expect(n.duration).toBeCloseTo(0.4)
    expect(n.pitchBends?.[0].time).toBe(0)
    expect(n.pitchBends?.[0].semitones).toBeCloseTo(1 / 3)
    expect(n.pitchBends?.[1].time).toBeCloseTo(0.1)
    expect(p.tracks[0].notes[0].duration).toBe(1)
  })
})
import { outsideRegion } from '../src/core/session'
it('preserves both tails of a sustained note during partial re-analysis', () => {
  const { t } = setup()
  const [left, right, next] = outsideRegion(t.notes, 0.2, 0.4)
  expect([left.end, right.start, right.end]).toEqual([0.2, 0.4, 1])
  expect(left.id).not.toBe(right.id)
  expect(next).toBe(t.notes[1])
  expect(left.pitchBends?.[0].time).toBe(0.2)
  expect(left.pitchBends?.[0].semitones).toBeCloseTo(1 / 3)
  expect(right.pitchBends).toEqual([{ time: 0.4, semitones: 0.5 }])
})

describe('local fingering search', () => {
  function longTrack() {
    const project = newProject()
    const t = project.tracks[0]
    t.notes = Array.from({ length: 1024 }, (_, i) =>
      note(
        { pitch: 64, velocity: 100, confidence: null, start: i, end: i + 0.6, string: 1, fret: 0 },
        t.id,
      ),
    )
    const store = useSession.getState
    store().load(project)
    return { store, t, current: () => store().project.tracks[0].notes }
  }
  it('updates the affected position and shares distant phrases with undo', () => {
    const { store, t, current } = longTrack()
    store().select([t.notes[500].id])
    store().apply('up', 0, 0, 100)
    expect(current()[500].pitch).toBe(65)
    const n = current()[500]
    expect(t.guitar.tuning.at(-n.string!)! + n.fret!).toBe(65)
    expect(current()[2]).toBe(t.notes[2])
    expect(current()[1023]).toBe(t.notes[1023])
    store().undo()
    expect(current()).toBe(t.notes)
  })
  it('keeps long held strings occupied at both context boundaries', () => {
    const { store, t, current } = longTrack()
    const anchor = t.notes[100]
    anchor.pinned = true
    anchor.end = 900
    anchor.duration = 800
    for (let i = 101; i < 900; i++) Object.assign(t.notes[i], { string: 2, fret: 5 })
    store().select([t.notes[500].id])
    store().apply('up', 0, 0, 100)
    expect(current()[100]).toMatchObject({ pinned: true, string: 1, fret: 0 })
    expect(current()[500].string).toBeDefined()
    expect(
      current()
        .slice(101, 900)
        .some((n) => n.string === 1),
    ).toBe(false)
    expect(current()[970]).toBe(t.notes[970])
  })
  it('sorts a pasted chord, assigns separate strings and supports deletion', () => {
    const { store, t, current } = longTrack()
    store().select([t.notes[0].id])
    store().apply('copy', 0, 0, 100)
    store().apply('paste', 777, 0, 100)
    const chord = current().filter((n) => n.start === 777)
    expect(chord).toHaveLength(2)
    expect(new Set(chord.map((n) => n.string)).size).toBe(2)
    expect(chord.every((n) => n.string)).toBe(true)
    expect(current()[1024]).toBe(t.notes.at(-1))
    store().apply('remove', 0, 0, 100)
    expect(current()).toHaveLength(1024)
    expect(current()[777].id).toBe(t.notes[777].id)
  })
  it.each(['remove', 'shorten', 'unsorted'] as const)(
    'releases every formerly occupied position after %s',
    (operation) => {
      const { store, t, current } = longTrack()
      const anchor = t.notes[0]
      Object.assign(anchor, { pitch: 40, string: 6, pinned: true, end: 580, duration: 580 })
      for (const n of t.notes.slice(1, 580))
        Object.assign(n, { pitch: 40, string: undefined, fret: undefined })
      if (operation === 'unsorted') t.notes.push(t.notes.shift()!)
      if (operation === 'shorten') {
        store().edit([{ ...anchor, end: 0.5 }, ...t.notes.slice(1)])
      } else {
        store().select([anchor.id])
        store().apply('remove', 0, 0, 100)
      }
      const released = current().filter((n) => n.start > 0 && n.start < 580)
      expect(released).toHaveLength(579)
      expect(released.every((n) => n.string === 6 && n.fret === 0)).toBe(true)
      store().undo()
      expect(current()[operation === 'unsorted' ? 1023 : 0]).toBe(anchor)
      expect(anchor.end).toBe(580)
    },
  )
  it('respects the neighbouring hand position on both sides of an edit', () => {
    const { store, t, current } = longTrack()
    t.notes = reassign(
      t,
      t.notes.slice(0, 520).map((n, i) => ({
        ...n,
        start: i / 10,
        end: i / 10 + 0.099,
        pitch: [255, 305].includes(i) ? 83 : [256, 304].includes(i) ? 53 : 64,
      })),
    )
    store().select([t.notes[280].id])
    store().apply('up', 0, 0, 100)
    const full = reassign(t, current())
    for (const i of [255, 256, 304, 305]) {
      expect(current()[i].fret).toBe(full[i].fret)
      expect(current()[i].string).toBe(full[i].string)
      expect(current()[i].pinned).toBeFalsy()
    }
  })
})
