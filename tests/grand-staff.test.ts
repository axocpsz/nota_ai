import { describe, expect, it } from 'vitest'
import { parseMidi } from 'midi-file'
import { barQuarters, clickQuarters, meterLabel, newProject, note } from '../src/core/model'
import { lowerStaff, printVoice, scoreAxis, staffMode } from '../src/music/staff'
import { midi } from '../src/music/midi'
import { musicXml } from '../src/music/score'
import { pack, unpack } from '../src/services/projects'

const tone = (pitch: number, start = 0, end = start + 0.5) =>
  note({ pitch, start, end, velocity: 80, confidence: null }, 'piano')

function piano() {
  const p = newProject()
  const t = p.tracks[0]
  Object.assign(t, { id: 'piano', program: 0 })
  t.notes = [tone(48), tone(60), tone(64), tone(67)]
  return p
}

describe('piano grand staff', () => {
  it('uses the instrument unless the user pinned a clef or a note', () => {
    const t = piano().tracks[0]
    expect(staffMode(t)).toBe('grand')
    expect(staffMode({ ...t, program: 33 })).toBe('bass')
    expect(staffMode({ ...t, staffMode: 'treble' })).toBe('treble')
    expect(t.notes.map((n) => lowerStaff(n))).toEqual([true, false, false, false])
    expect(lowerStaff(t.notes[1], 61)).toBe(true)
    expect(lowerStaff({ ...t.notes[0], staff: 1 })).toBe(false)
    expect(lowerStaff({ ...t.notes[2], staff: 2 })).toBe(true)
  })

  it('loads legacy quarter meters and round-trips manual overrides through .nota', async () => {
    const p = piano()
    const reload = async () => (await unpack(pack(p, new Map()))).project
    expect(meterLabel(await reload())).toBe('4/4')
    Object.assign(p, { meter: 12, beatType: 8, bpm: 97.5 })
    Object.assign(p.tracks[0], { staffMode: 'grand', splitPitch: 65 })
    p.tracks[0].notes[2].staff = 1
    expect(await reload()).toEqual(p)
  })

  it('reserves horizontal space for repeated notes and keeps the seek map invertible', () => {
    const notes = [tone(60, 0), tone(61, 0.008), tone(60, 0.02), tone(62, 1.99), tone(65, 2.01)]
    const axis = scoreAxis([...notes].reverse(), 2, 10)
    const starts = notes.map((n) => axis.starts.get(n.id)!)
    expect(starts).toEqual([0, 0, 0.02, 1.99, 2.01])
    expect(axis.pixel(0.02)).toBeGreaterThan(52)
    expect(axis.pixel(2.01) - axis.pixel(1.99)).toBeGreaterThan(90)
    for (const t of [0, 0.001, 0.019, 1, 1.995, 2, 2.012, 4, 50])
      expect(axis.seconds(axis.pixel(t))).toBeCloseTo(t, 8)
    expect(scoreAxis([], 2, 10).pixel(2)).toBeGreaterThanOrEqual(72)
  })

  it('exports two audible staves with a common clock, accurate ties and no duplicate TAB', () => {
    const p = piano()
    Object.assign(p, { meter: 12, beatType: 8, bpm: 120 })
    const t = p.tracks[0]
    t.notes[0].end = 4
    t.notes[0].duration = 4
    t.notes.push(tone(69, 0.1, 0.6))
    const xml = musicXml(p, 'score')
    expect(xml).toContain('<beats>12</beats><beat-type>8</beat-type>')
    expect(xml).toContain('<staves>2</staves>')
    expect(xml).toContain('<clef number="1"><sign>G</sign><line>2</line></clef>')
    expect(xml).toContain('<clef number="2"><sign>F</sign><line>4</line></clef>')
    expect(xml.match(/<measure number=/g)).toHaveLength(2)
    expect(xml.match(/<pitch>/g)).toHaveLength(6)
    expect(xml.match(/<backup><duration>5760<\/duration><\/backup>/g)).toHaveLength(3)
    expect(xml.match(/<voice>3<\/voice>/g)).toHaveLength(3)
    expect(xml).toContain('<tie type="start"/>')
    expect(xml).toContain('<tie type="stop"/>')
    expect(xml).not.toMatch(/dynamics="0"|TAB|<string>/)
    t.staffMode = 'bass'
    const single = musicXml(p, 'score')
    expect(single).toContain('<sign>F</sign>')
    expect(single).not.toMatch(/<staves>|<sign>G/)
  })

  it('keeps an empty staff and respects a manual hand crossing', () => {
    const p = piano()
    p.tracks[0].notes = [{ ...tone(72), staff: 2 }]
    const xml = musicXml(p, 'score')
    expect(xml).toMatch(/<rest measure="yes"\/>.*?<staff>1<\/staff>/)
    expect(xml).toMatch(/<octave>5<\/octave>.*?<staff>2<\/staff>/)
    expect(xml.match(/<pitch>/g)).toHaveLength(1)
  })

  it('limits pedal overlap only for simplified printing and retains fast re-attacks', () => {
    const notes = [
      tone(60, 0, 2),
      tone(64, 0.012, 1.7),
      tone(60, 0.05, 0.85),
      tone(65, 0.61, 0.946),
    ]
    const copy = structuredClone(notes)
    const printed = printVoice(notes, 120)
    expect(printed.map((n) => n.start)).toEqual([0, 0, 0.125, 0.625])
    expect(printed.map((n) => n.end)).toEqual([0.125, 0.125, 0.625, 1])
    const p = piano()
    p.tracks[0].notes = notes
    const exact = musicXml(p, 'score')
    const simple = musicXml(p, 'score', true)
    expect(simple).not.toEqual(exact)
    expect(simple).toContain('<chord/>')
    expect(musicXml(p, 'score')).toEqual(exact)
    expect(notes).toEqual(copy)
  })

  it.each([0, 1] as const)(
    'uses the compound meter and fractional tempo in MIDI type %i',
    (type) => {
      const p = piano()
      Object.assign(p, { meter: 12, beatType: 8, bpm: 97.5 })
      expect(barQuarters(p)).toBe(6)
      expect(clickQuarters(p)).toBe(1.5)
      expect(clickQuarters({ ...p, meter: 3 })).toBe(0.5)
      const events = parseMidi(midi(p, type)).tracks.flat()
      expect(events.find((e) => e.type === 'timeSignature')).toMatchObject({
        numerator: 12,
        denominator: 8,
        metronome: 36,
      })
      expect(events.find((e) => e.type === 'setTempo')).toMatchObject({
        microsecondsPerBeat: 615385,
      })
      expect(events.filter((e) => e.type === 'noteOn')).toHaveLength(4)
    },
  )
})
