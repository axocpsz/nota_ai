import { describe, expect, it } from 'vitest'
import { parseMidi } from 'midi-file'
import { defaultGuitar, newProject, newTrack, note, type Note } from '../core/model'
import {
  assign,
  chordAt,
  detectBpm,
  detectKey,
  midi,
  musicXml,
  positions,
  tabs,
  tunings,
} from './index'

const tone = (pitch: number, start = 0, end = start + 0.5) =>
  note({ pitch, start, end, velocity: 87, confidence: 0.7 }, 'track')
const guitar = defaultGuitar()
describe('fingering', () => {
  it('generates standard and extended tunings', () => {
    expect(tunings['E Standard']).toEqual(guitar.tuning)
    expect(tunings['Drop D'][0]).toBe(38)
    expect(tunings['Drop C#'][0]).toBe(37)
    expect(tunings['7 · Drop A']).toHaveLength(7)
    expect(tunings['Бас 5 · B Standard'][0]).toBe(23)
    expect(new Set(Object.values(tunings).map((t) => t.length))).toEqual(new Set([4, 5, 6, 7, 8]))
  })
  it('keeps capo relative, limits frets and finds alternate choices', () => {
    expect(positions(tone(64), guitar)).toEqual([
      { string: 1, fret: 0 },
      { string: 2, fret: 5 },
      { string: 3, fret: 9 },
      { string: 4, fret: 14 },
      { string: 5, fret: 19 },
      { string: 6, fret: 24 },
    ])
    expect(positions(tone(42), { ...guitar, capo: 2 })).toEqual([{ string: 6, fret: 0 }])
    expect(positions(tone(89), { ...guitar, capo: 4 })).toEqual([])
  })
  it('respects manual positions, release boundaries and input order', () => {
    const locked = { ...tone(64, 0, 1), pinned: true, string: 2, fret: 5 }
    const input = [tone(59, 1), tone(59, 0.2), locked]
    const out = assign(input, guitar)
    expect(out[2]).toMatchObject(locked)
    expect(out[0].string).toBe(2)
    expect(out[1].string).not.toBe(2)
    expect(input[0].string).toBeUndefined()
  })
  it('does not silently move a locked note to accommodate an overlap', () => {
    const pinned = { ...tone(41, 0.1, 0.4), pinned: true, string: 6, fret: 1 }
    const out = assign([tone(40, 0, 1), pinned], guitar)
    expect(out[0].string).toBeUndefined()
    expect(out[1].pinned).toBe(true)
  })
  it('chooses a non-greedy assignment when a later tone needs the lower string', () => {
    const out = assign([tone(45, 0, 1), tone(40, 0.2, 0.8)], {
      ...guitar,
      position: 5,
      preferOpen: false,
    })
    expect(out.map((n) => n.string)).toEqual([5, 6])
  })
  it('supports a full barre and reports impossible notes', () => {
    const out = assign(
      [41, 48, 53, 57, 60, 65, 112].map((p) => tone(p)),
      guitar,
    )
    expect(new Set(out.slice(0, 6).map((n) => n.string))).toEqual(new Set([1, 2, 3, 4, 5, 6]))
    expect(out[6].string).toBeUndefined()
    expect(out[6].pitch).toBe(112)
  })
  it('checks overlapping notes against tuning, fret span and occupied strings', () => {
    let seed = 217
    const next = () => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    const notes = Array.from({ length: 300 }, (_, i) =>
      tone(37 + Math.floor(next() * 48), i * 0.04, i * 0.04 + next() * 0.55 + 0.03),
    )
    for (const tuning of [
      tunings['E Standard'],
      tunings['Бас 5 · B Standard'],
      tunings['8 · F# Standard'],
    ]) {
      const g = { ...guitar, tuning, capo: 2, stretch: 4 }
      const assigned = assign(notes, g)
      for (const n of assigned) {
        if (n.string === undefined) continue
        expect(tuning[tuning.length - n.string] + g.capo + n.fret!).toBe(n.pitch)
        expect(n.fret! + g.capo).toBeLessThanOrEqual(g.frets)
        const sounding = assigned.filter(
          (other) => other.string !== undefined && other.start <= n.start && n.start < other.end,
        )
        expect(new Set(sounding.map((m) => m.string)).size).toBe(sounding.length)
        const fingers = sounding.map((m) => m.fret!).filter((f) => f > 0)
        if (fingers.length)
          expect(Math.max(...fingers) - Math.min(...fingers)).toBeLessThanOrEqual(g.stretch)
      }
    }
  })
})

describe('musical analysis', () => {
  it('rejects silence, flat histograms, short material and unsupported chords', () => {
    expect(detectKey([])).toBe('')
    expect(detectKey([tone(57)])).toBe('')
    expect(detectKey(Array.from({ length: 12 }, (_, i) => tone(60 + i)))).toBe('')
    expect(chordAt([tone(60), tone(61), tone(64)], 0)).toBe('')
    expect(detectBpm([tone(60), tone(64)])).toBeNull()
  })
  it('identifies isolated triads, inversions and sevenths', () => {
    const major = [60, 64, 67].map((n) => tone(n))
    const minor = [57, 60, 64].map((n) => tone(n))
    expect(chordAt(major, 0)).toBe('C')
    expect(chordAt(major, 0.5)).toBe('')
    expect(chordAt(minor, 0)).toBe('Am')
    expect(chordAt([tone(64), tone(67), tone(72)], 0)).toBe('C/E')
    expect(chordAt([...major, tone(70)], 0)).toBe('C7')
    expect(detectKey(major)).toBe('C')
    expect(detectKey(minor)).toBe('Am')
  })
  it.each([60, 80, 96, 120, 152, 180])(
    'detects an evenly spaced pulse near %d with onset jitter',
    (bpm) => {
      const notes = Array.from({ length: 23 }, (_, i) =>
        tone(64, (i * 60) / bpm + 0.005 * Math.sin(i)),
      )
      const chord = notes.map((n) => tone(67, n.start + 0.009))
      expect(detectBpm([...notes, ...chord])).toBe(bpm)
    },
  )
})

function fixture() {
  const p = newProject('Тест <нот> & TAB')
  p.bpm = 120
  p.meter = 3
  p.key = 'Am'
  const t = p.tracks[0]
  t.name = 'Гитара & <моно>'
  t.notes = [tone(60, 0, 1.75), tone(64, 0, 1.75), tone(67, 0.25, 0.75), tone(64, 1.75, 2)]
  const bass = newTrack('Бас')
  bass.program = 33
  bass.notes = [tone(41, 0, 1)]
  p.tracks.push(bass)
  return p
}

describe('MIDI file compatibility', () => {
  it.each([0, 1] as const)('reads type %d with midi-file', (format) => {
    const p = fixture()
    const file = parseMidi(midi(p, format))
    expect(file.header).toMatchObject({
      format,
      ticksPerBeat: 960,
      numTracks: format === 1 ? 3 : 1,
    })
    const all = file.tracks.flat()
    expect(all.find((e) => e.type === 'setTempo')).toMatchObject({ microsecondsPerBeat: 500000 })
    expect(all.find((e) => e.type === 'timeSignature')).toMatchObject({
      numerator: 3,
      denominator: 4,
    })
    expect(all.find((e) => e.type === 'keySignature')).toMatchObject({ key: 0, scale: 1 })
    expect(all.filter((e) => e.type === 'noteOn')).toHaveLength(5)
    expect(all.filter((e) => e.type === 'noteOff')).toHaveLength(5)
    expect(all.find((e) => e.type === 'noteOn')).toMatchObject({ velocity: 87 })
    expect(all.filter((e) => e.type === 'programChange').map((e) => e.programNumber)).toEqual([
      27, 33,
    ])
    const part = file.tracks[format]
    let tick = 0
    const timed = part
      .map((e) => ({ e, t: (tick += e.deltaTime) }))
      .filter(({ e }) => 'noteNumber' in e && e.noteNumber === 64)
    expect(timed.map(({ e, t }) => [e.type, t])).toEqual([
      ['noteOn', 0],
      ['noteOff', 3360],
      ['noteOn', 3360],
      ['noteOff', 3840],
    ])
    expect(file.tracks.every((t) => t.at(-1)?.type === 'endOfTrack')).toBe(true)
  })
  it('isolates bends from simultaneous clean notes and resets before reuse', () => {
    const p = fixture()
    p.tracks[0].notes[0].pitchBends = [{ time: 0.25, semitones: 3 }]
    const events = parseMidi(midi(p, 1)).tracks[1]
    expect(events.filter((e) => e.type === 'noteOn').map((e) => e.channel)).toEqual([0, 1, 1, 0])
    const wheel = events.filter((e) => e.type === 'pitchBend')
    expect(wheel.every((e) => e.channel === 0)).toBe(true)
    expect(wheel.length).toBeGreaterThan(2)
    expect(wheel.slice(-2).map((e) => e.value)).toEqual([8191, 0])
    expect(events.find((e) => e.type === 'controller' && e.controllerType === 6)).toMatchObject({
      value: 3,
    })
  })
  it('reserves the GM drum channel and selects another port for large projects', () => {
    const p = fixture()
    p.tracks = Array.from({ length: 17 }, () => ({ ...newTrack(), notes: [tone(61)] }))
    expect(() => midi(p, 0)).toThrow(/MIDI 1/)
    const { tracks } = parseMidi(midi(p, 1))
    expect(tracks.flat().some((e) => e.type === 'noteOn' && e.channel === 9)).toBe(false)
    expect(tracks[16].find((e) => e.type === 'portPrefix')).toMatchObject({ port: 1 })
  })
  it('handles a large variable-length delta', () => {
    const p = fixture()
    p.tracks[0].notes = [tone(60, 550, 551)]
    const { tracks } = parseMidi(midi(p, 1))
    expect(tracks[1].find((e) => e.type === 'noteOn')).toMatchObject({ deltaTime: 1056000 })
  })
})

describe('score and tab export', () => {
  it('escapes user text, writes meter, voices, ties, rests, tempo and TAB staff', () => {
    const xml = musicXml(fixture(), 'combined')
    expect(xml).toContain('Тест &lt;нот&gt; &amp; TAB')
    expect(xml).toContain('<beats>3</beats>')
    expect(xml).toContain('<sound tempo="120"/>')
    expect(xml).toContain('<clef number="2"><sign>TAB</sign>')
    expect(xml).toContain('<chord/>')
    expect(xml).toContain('<tie type="start"/>')
    expect(xml).toContain('<tie type="stop"/>')
    expect(xml).toContain('<backup>')
    expect(xml).toContain('<rest measure="yes"/>')
    expect(xml).toContain('<technical><string>')
  })
  it('retains a triplet ratio and lower strings in TXT', () => {
    const p = fixture()
    p.tracks[0].notes = [tone(40, 0, 1 / 6)]
    const xml = musicXml(p)
    expect(xml).toContain('<actual-notes>3</actual-notes>')
    expect(tabs(p)).toContain('E2|0-')
  })
  it('reports unreachable frets instead of silently omitting a note', () => {
    const p = fixture()
    p.tracks[0].notes = [tone(97)]
    expect(() => musicXml(p, 'tabs')).toThrow(/строй/)
    expect(tabs(p)).toContain('Без позиции')
    expect(musicXml(p)).toContain('<octave>7</octave>')
  })
})
