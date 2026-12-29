import { label, type Note, type Project, type Track } from '../core/model'
import { signature } from './analysis'
import { assign } from './guitar'

export type ScoreView = 'score' | 'tabs' | 'combined'
const divisions = 960
const escape = (s: string) =>
  s
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const sharp = ['C', 'C+', 'D', 'D+', 'E', 'F', 'F+', 'G', 'G+', 'A', 'A+', 'B']
const flat = ['C', 'D-', 'D', 'E-', 'E', 'F', 'G-', 'G', 'A-', 'A', 'B-', 'B']

function pitchXml(pitch: number, flats: boolean, tuning = false) {
  const name = (flats ? flat : sharp)[pitch % 12]
  const prefix = tuning ? 'tuning-' : ''
  const octave = Math.floor(pitch / 12) - 1
  if (octave < 0)
    throw new Error('В MusicXML доступны октавы от 0 до 9. Поднимите субконтроктаву на октаву.')
  return (
    '<' +
    prefix +
    'step>' +
    name[0] +
    '</' +
    prefix +
    'step>' +
    (name.length > 1 ? '<' + prefix + 'alter>' + (flats ? -1 : 1) + '</' + prefix + 'alter>' : '') +
    '<' +
    prefix +
    'octave>' +
    octave +
    '</' +
    prefix +
    'octave>'
  )
}
function staffDetails(track: Track, staff: number) {
  const { tuning, capo } = track.guitar
  return (
    '<staff-details number="' +
    staff +
    '"><staff-lines>' +
    tuning.length +
    '</staff-lines>' +
    tuning
      .map(
        (p, i) =>
          '<staff-tuning line="' + (i + 1) + '">' + pitchXml(p, false, true) + '</staff-tuning>',
      )
      .join('') +
    '<capo>' +
    capo +
    '</capo></staff-details>'
  )
}
function attributes(project: Project, track: Track, view: ScoreView) {
  const key = signature(project.key)
  const bass =
    (track.program >= 32 && track.program <= 39) ||
    (track.notes.length > 0 &&
      track.notes.reduce((s, n) => s + n.pitch, 0) / track.notes.length < 52)
  const tab = view === 'combined' ? 2 : 1
  let result = '<attributes><divisions>' + divisions + '</divisions>'
  if (key)
    result +=
      '<key><fifths>' +
      key.fifths +
      '</fifths><mode>' +
      (key.minor ? 'minor' : 'major') +
      '</mode></key>'
  result += '<time><beats>' + project.meter + '</beats><beat-type>4</beat-type></time>'
  if (view === 'combined') result += '<staves>2</staves>'
  if (view !== 'tabs')
    result +=
      '<clef number="1">' +
      (bass ? '<sign>F</sign><line>4</line>' : '<sign>G</sign><line>2</line>') +
      '</clef>'
  if (view !== 'score')
    result +=
      '<clef number="' +
      tab +
      '"><sign>TAB</sign><line>' +
      Math.ceil(track.guitar.tuning.length / 2) +
      '</line></clef>' +
      staffDetails(track, tab)
  return result + '</attributes>'
}
function durationTag(ticks: number) {
  const labels = ['whole', 'half', 'quarter', 'eighth', '16th', '32nd', '64th', '128th']
  for (let i = 0; i < labels.length; i++) {
    const length = (4 * divisions) / 2 ** i
    const tag = '<type>' + labels[i] + '</type>'
    if (ticks === length) return tag
    if (ticks === length * 1.5) return tag + '<dot/>'
    if (ticks === (length * 2) / 3)
      return (
        tag +
        '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'
      )
  }
  // MusicXML allows exact sounding durations without a preset glyph.
  return ''
}
type Slice = { note: Note; from: number; to: number; before: boolean; after: boolean }
type Voice = Slice[][]
function makeBars(notes: Note[], tick: (s: number) => number, bar: number) {
  const bars = new Map<number, Voice[]>()
  for (const note of notes) {
    const start = tick(note.start),
      end = Math.max(tick(note.end), start + 1)
    for (let cursor = start; cursor < end;) {
      const m = Math.floor(cursor / bar),
        edge = (m + 1) * bar
      const from = cursor - m * bar,
        to = Math.min(end, edge) - m * bar
      const event = { note, from, to, before: cursor !== start, after: end > edge }
      const voices = bars.get(m) ?? []
      if (!voices.length) bars.set(m, voices)
      const last = (v: Voice) => v[v.length - 1]
      const together = voices.find((v) => last(v)[0].from === from && last(v)[0].to === to)
      if (together) last(together).push(event)
      else {
        const free = voices.find((v) => last(v)[0].to <= from)
        if (free) free.push([event])
        else voices.push([[event]])
      }
      cursor = Math.min(edge, end)
    }
  }
  return bars
}
function noteXml(
  slice: Slice,
  voice: number,
  staff: number,
  flats: boolean,
  chord: boolean,
  muted: boolean,
) {
  const { note: n, from, to, before, after } = slice
  const ties = (tag: string) =>
    (before ? '<' + tag + ' type="stop"/>' : '') + (after ? '<' + tag + ' type="start"/>' : '')
  let technical = ''
  if (n.string && n.fret !== undefined)
    technical += '<string>' + n.string + '</string><fret>' + n.fret + '</fret>'
  if (n.technique && !before)
    technical +=
      '<other-technical>' + escape(n.technique) + (n.tentative ? '?' : '') + '</other-technical>'
  const markings = ties('tied') + (technical ? '<technical>' + technical + '</technical>' : '')
  return (
    '<note dynamics="' +
    (muted ? '0' : ((n.velocity * 100) / 90).toFixed(3)) +
    '">' +
    (chord ? '<chord/>' : '') +
    '<pitch>' +
    pitchXml(n.pitch, flats) +
    '</pitch><duration>' +
    (to - from) +
    '</duration>' +
    ties('tie') +
    '<voice>' +
    voice +
    '</voice>' +
    durationTag(to - from) +
    '<staff>' +
    staff +
    '</staff>' +
    (markings ? '<notations>' + markings + '</notations>' : '') +
    '</note>'
  )
}
function measureContent(voices: Voice[], bar: number, flats: boolean, combined: boolean) {
  let result = ''
  for (let staff = 1; staff <= (combined ? 2 : 1); staff++) {
    for (let i = 0; i < voices.length; i++) {
      if (i || staff === 2) result += '<backup><duration>' + bar + '</duration></backup>'
      const voice = i + 1 + (staff - 1) * voices.length
      const rest = (n: number) =>
        n > 0
          ? '<note>' +
            (n === bar ? '<rest measure="yes"/>' : '<rest/>') +
            '<duration>' +
            n +
            '</duration><voice>' +
            voice +
            '</voice>' +
            (n === bar ? '' : durationTag(n)) +
            '<staff>' +
            staff +
            '</staff></note>'
          : ''
      let cursor = 0
      for (const chord of voices[i]) {
        result += rest(chord[0].from - cursor)
        for (let j = 0; j < chord.length; j++)
          result += noteXml(chord[j], voice, staff, flats, j > 0, staff === 2)
        cursor = chord[0].to
      }
      result += rest(bar - cursor)
    }
  }
  return result
}

export function musicXml(project: Project, view: ScoreView = 'score'): string {
  const tick = (s: number) => Math.round((s * project.bpm * divisions) / 60)
  const bar = project.meter * divisions
  const end = project.tracks.reduce(
    (t, track) => track.notes.reduce((v, n) => Math.max(v, tick(n.end), tick(n.start) + 1), t),
    0,
  )
  const measures = Math.max(1, Math.ceil(end / bar))
  if (measures * project.tracks.length > 200000)
    throw new Error('Слишком много тактов. Выберите более короткий фрагмент.')
  const flats = (signature(project.key)?.fifths ?? 0) < 0
  const parts = project.tracks.map((t, i) => {
    const p = 'P' + (i + 1)
    const ins = p + '-I1'
    return (
      '<score-part id="' +
      p +
      '"><part-name>' +
      escape(t.name) +
      '</part-name><score-instrument id="' +
      ins +
      '"><instrument-name>' +
      escape(t.name) +
      '</instrument-name></score-instrument><midi-instrument id="' +
      ins +
      '"><midi-program>' +
      (t.program + 1) +
      '</midi-program><volume>' +
      (100 * t.volume).toFixed(2) +
      '</volume><pan>' +
      (90 * t.pan).toFixed(2) +
      '</pan></midi-instrument></score-part>'
    )
  })
  const streams = project.tracks.map((t, index) => {
    const notes = view === 'score' ? t.notes : assign(t.notes, t.guitar)
    if (view !== 'score' && notes.some((n) => !n.string))
      throw new Error(
        'Не все ноты можно сыграть в этом строе. Измените строй или экспортируйте только ноты.',
      )
    const bars = makeBars(
      [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch),
      tick,
      bar,
    )
    let result = '<part id="P' + (index + 1) + '">'
    for (let i = 0; i < measures; i++) {
      result += '<measure number="' + (i + 1) + '">'
      if (!i) {
        result += attributes(project, t, view)
        if (!index)
          result +=
            '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>' +
            project.bpm +
            '</per-minute></metronome></direction-type><sound tempo="' +
            project.bpm +
            '"/></direction>'
      }
      result += measureContent(bars.get(i) ?? [[]], bar, flats, view === 'combined') + '</measure>'
    }
    return result + '</part>'
  })
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>' +
    escape(project.title) +
    '</work-title></work><part-list>' +
    parts.join('') +
    '</part-list>' +
    streams.join('') +
    '</score-partwise>'
  )
}

export function tabs(project: Project): string {
  const out = [project.title, project.bpm + ' BPM · ' + project.meter + '/4 · ' + project.key, '']
  for (const t of project.tracks) {
    const notes = assign(t.notes, t.guitar).sort((a, b) => a.start - b.start)
    const { tuning, capo } = t.guitar
    out.push(t.name + ' · ' + tuning.map(label).join(' ') + ' · каподастр ' + capo)
    const width = 72,
      slots = project.meter * 4,
      scale = project.bpm / 15
    const bars = new Map<number, Map<number, Note[]>>()
    const missing: string[] = []
    let last = 0
    for (const n of notes) {
      const step = Math.round(n.start * scale),
        bar = Math.floor(step / slots)
      last = Math.max(last, bar)
      if (!n.string) {
        missing.push(label(n.pitch) + ' @ ' + n.start.toFixed(3) + ' c')
        continue
      }
      const line = bars.get(bar) ?? new Map<number, Note[]>()
      const group = line.get(step % slots) ?? []
      group.push(n)
      line.set(step % slots, group)
      bars.set(bar, line)
    }
    let block: string[] = []
    const dump = () => {
      if (block.length) out.push(...block, '')
      block = []
    }
    for (let i = 0; i <= last; i++) {
      const bar = bars.get(i)
      if (!bar) {
        let next = i + 1
        while (next <= last && !bars.has(next)) next++
        dump()
        out.push('Пауза · ' + (next - i) + ' такт(ов)')
        i = next - 1
        continue
      }
      const rows = Array(tuning.length).fill('|')
      for (let step = 0; step < slots; step++) {
        const cells = Array<string>(tuning.length).fill('')
        for (const n of bar.get(step) ?? []) {
          const j = n.string! - 1
          const technique = n.technique ? '(' + n.technique + (n.tentative ? '?' : '') + ')' : ''
          cells[j] += (cells[j] ? '/' : '') + n.fret + technique
        }
        const w = Math.max(2, ...cells.map((c) => c.length + 1))
        cells.forEach((v, j) => (rows[j] += v.padEnd(w, '-')))
      }
      if (block.length && block[0].length + rows[0].length > width) dump()
      if (!block.length)
        block = tuning
          .slice()
          .reverse()
          .map((n) => label(n).padStart(4))
      rows.forEach((r, j) => (block[j] += r))
      if (i === last || !bars.has(i + 1) || block[0].length + 2 * slots + 1 > width) {
        block = block.map((r) => r + '|')
        dump()
      }
    }
    dump()
    if (missing.length) out.push('Без позиции · ' + missing.join(', '))
    out.push('')
  }
  return out.join('\n')
}
