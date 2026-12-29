import { describe, expect, it } from 'vitest'
import { newProject, note } from '../src/core/model'
import { useSession, cutProject } from '../src/core/session'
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
