import { describe, expect, it } from 'vitest'
import { parseMidi } from 'midi-file'
import { bendAtTime, clipBends } from '../src/core/bends'
import { newProject, note } from '../src/core/model'
import { cutProject, outsideRegion, useSession } from '../src/core/session'
import { editSelection } from '../src/editor/geometry'
import { midi } from '../src/music/midi'
import { pack, unpack } from '../src/services/projects'

function fixture() {
  const project = newProject()
  const track = project.tracks[0]
  const detected = {
    start: 0.125,
    end: 2.125,
    pitch: 60,
    velocity: 90,
    confidence: 0.86,
    pitchBends: [
      { time: 0.625, semitones: 2 },
      { time: 1.125, semitones: -1 },
    ],
  }
  track.raw = [detected]
  const n = note(detected, track.id)
  track.notes = [n]
  return { project, track, n }
}

describe('pitch curves in project seconds', () => {
  it('distinguishes a ramp from an explicit initial bend and sustains the final value', () => {
    const { n } = fixture()
    expect(bendAtTime(n, 0)).toBe(0)
    expect(bendAtTime(n, n.start)).toBe(0)
    expect(bendAtTime(n, 0.375)).toBe(1)
    expect(bendAtTime(n, 0.625)).toBe(2)
    expect(bendAtTime(n, 0.875)).toBe(0.5)
    expect(bendAtTime(n, 2)).toBe(-1)
    expect(bendAtTime({ start: n.start }, 1)).toBe(0)
    const release = {
      start: 1,
      pitchBends: [
        { time: 1, semitones: 2 },
        { time: 2, semitones: 0 },
      ],
    }
    expect(bendAtTime(release, 1)).toBe(2)
    expect(bendAtTime(release, 1.5)).toBe(1)
  })
  it('keeps both ends of a ramp even if no original point is inside the cut', async () => {
    const { project, n } = fixture()
    const cut = cutProject(project, 0.25, 0.5)
    const curve = [
      { time: 0, semitones: 0.5 },
      { time: 0.25, semitones: 1.5 },
    ]
    expect(cut.tracks[0].notes[0].pitchBends).toEqual(curve)
    expect(cut.tracks[0].raw[0].pitchBends).toEqual(curve)
    expect((await unpack(pack(cut, new Map()))).project).toEqual(cut)
    expect(clipBends(n, 0.625, 1.125)).toEqual(n.pitchBends)
    const [, tail] = outsideRegion([n], 0.25, 0.5)
    expect(tail.pitchBends?.[0]).toEqual({ time: 0.5, semitones: 1.5 })
    expect(n.pitchBends?.[0].time).toBe(0.625)
  })
  it('canonicalizes duplicate timestamps without changing incoming points', () => {
    const { n } = fixture()
    const points = [
      { time: 1, semitones: -1 },
      { time: 0.5, semitones: 2 },
      { time: 1, semitones: 0.5 },
    ]
    const normalized = note({ ...n, pitchBends: points }, n.trackId)
    expect(normalized.pitchBends).toEqual([points[1], points[2]])
    expect(points[0]).toEqual({ time: 1, semitones: -1 })
  })
  it('translates a curve once through drag, resize, quantize, paste and undo', () => {
    const { project, track, n } = fixture()
    const store = useSession.getState
    const current = () => store().project.tracks[0].notes[0]
    const ids = new Set([n.id])
    store().load(project)
    store().select([n.id])
    store().edit(editSelection([n], ids, n, 'move', 0.5, 2, 0, 0))
    expect(current().pitch).toBe(62)
    expect(current().pitchBends?.[0].time).toBe(1.125)
    store().apply('quantize', 0, 0.5, 100)
    expect(current().start).toBe(0.5)
    expect(current().pitchBends?.[0].time).toBe(1)
    store().edit(editSelection([current()], ids, current(), 'resize', -1.75, 0, 0, 0))
    expect(current().pitchBends).toEqual([{ time: 0.75, semitones: 1 }])
    store().apply('copy', 0, 0, 100)
    store().apply('paste', 3, 0, 100)
    expect(store().project.tracks[0].notes[1].pitchBends).toEqual([{ time: 3.25, semitones: 1 }])
    store().undo()
    store().undo()
    expect(current().pitchBends?.[1].time).toBe(1.5)
    expect(track.raw[0].pitchBends?.[0].time).toBe(0.625)
  })
  it('bounds densely sampled and very long wheel curves without duplicate tick or value', () => {
    for (const count of [1, 10000]) {
      const { project, n } = fixture()
      n.end = 86400
      n.pitchBends = Array.from({ length: count }, (_, i) => ({
        time: (86399 * (i + 1)) / count,
        semitones: count === 1 ? 2 : i / count,
      }))
      let tick = 0
      const bends = parseMidi(midi(project, 1)).tracks[1].flatMap((e) => {
        tick += e.deltaTime
        return e.type === 'pitchBend' ? [{ value: e.value, tick }] : []
      })
      expect(bends.length).toBeLessThanOrEqual(4097)
      expect(
        bends.every((p, i) => !i || (p.tick > bends[i - 1].tick && p.value !== bends[i - 1].value)),
      ).toBe(true)
      expect(bends.at(-2)?.value).toBe(count === 1 ? 8191 : 4096)
      expect(bends.at(-1)?.value).toBe(0)
    }
  })
  it.each([0, 1] as const)(
    'starts a cropped MIDI type %i with the current wheel value and resets at note-off',
    (format) => {
      const { project } = fixture()
      const cut = cutProject(project, 0.25, 0.5)
      const file = parseMidi(midi(cut, format))
      let tick = 0
      const events = file.tracks[format].map((event) => ({
        event,
        tick: (tick += event.deltaTime),
      }))
      const bends = events.filter(({ event }) => event.type === 'pitchBend')
      expect(bends[0]).toMatchObject({ tick: 0, event: { channel: 0, value: 2048 } })
      expect(events.indexOf(bends[0])).toBeLessThan(
        events.findIndex(({ event }) => event.type === 'noteOn'),
      )
      expect(bends.at(-2)).toMatchObject({ tick: 479, event: { value: 6144 } })
      expect(bends.at(-1)).toMatchObject({ tick: 480, event: { value: 0 } })
    },
  )
})
