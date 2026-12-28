import '@fontsource/bravura/symbols.css'
import { clamp, label, type Guitar, type Note, type Project } from '../core/model'
import { KEYS } from './geometry'
import { noteInfo, type LaneProps } from './Piano'

const natural = [0, 2, 4, 5, 7, 9, 11]
const lineGap = 13
const glyph = String.fromCodePoint
const mod = (n: number, d: number) => ((n % d) + d) % d
// Number of accidentals for each tonic in chromatic order, choosing the simpler
// enharmonic signature when the editor uses a sharp name for a flat key.
function signature(key: string) {
  const keyNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
  const root = keyNames.indexOf(key.replace(/m$/, '').replace('#', '♯'))
  return root < 0
    ? 0
    : [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][(root + (key.endsWith('m') ? 3 : 0)) % 12]
}
function keySpelling(key: string) {
  const fifths = signature(key)
  const accidental = [0, 0, 0, 0, 0, 0, 0]
  for (let i = 0; i < Math.abs(fifths); i++) {
    accidental[(fifths > 0 ? [3, 0, 4, 1, 5, 2, 6] : [6, 2, 5, 1, 4, 0, 3])[i]] = Math.sign(fifths)
  }
  return { fifths, accidental }
}
function spelling(pitch: number, key: string) {
  const oct = Math.floor(pitch / 12),
    pc = pitch % 12
  const { fifths, accidental } = keySpelling(key)
  let degree = natural.findIndex((v, i) => mod(v + accidental[i], 12) === pc)
  if (degree < 0) degree = natural.indexOf(pc)
  if (degree < 0) degree = natural.indexOf(pc + (fifths < 0 ? 1 : -1))
  const octaveOffset = pc === 0 && degree === 6 ? -1 : pc === 11 && degree === 0 ? 1 : 0
  return {
    degree: (oct + octaveOffset) * 7 + degree,
    alter: pc - natural[degree] - 12 * octaveOffset,
  }
}
export const staffY = (pitch: number, center: number, bass: boolean, key: string) =>
  center + (((bass ? 29 : 41) - spelling(pitch, key).degree) * lineGap) / 2
export function staffPitch(y: number, center: number, bass: boolean, key: string) {
  const degree = (bass ? 29 : 41) - Math.round(((y - center) * 2) / lineGap)
  const letter = mod(degree, 7)
  return clamp(
    Math.floor(degree / 7) * 12 + natural[letter] + keySpelling(key).accidental[letter],
    0,
    127,
  )
}
export function stringSpacing(guitar: Guitar, height: number) {
  return clamp((height - 78) / Math.max(guitar.tuning.length - 1, 1), 16, 34)
}
export function tabY(string: number, guitar: Guitar, height: number) {
  return height / 2 + (string - (1 + guitar.tuning.length) / 2) * stringSpacing(guitar, height)
}
export function tabString(y: number, guitar: Guitar, height: number) {
  return clamp(
    1 + Math.round((y - tabY(1, guitar, height)) / stringSpacing(guitar, height)),
    1,
    guitar.tuning.length,
  )
}

interface NotationProps extends LaneProps {
  project: Project
  guitar: Guitar
  height: number
  leftTime: number
  rightTime: number
  bass: boolean
}
export function Tab({ notes, x, zoom, height, guitar, selected, active }: NotationProps) {
  const y = (s: number) => tabY(s, guitar, height)
  return (
    <>
      {guitar.tuning.map((_, i) => (
        <path
          key={i}
          d={`M0 ${y(i + 1)}h9000`}
          stroke="var(--muted)"
          strokeWidth={0.85 + i * 0.1}
        />
      ))}
      {notes.map((n) => {
        const lit = selected.has(n.id) || active.has(n.id)
        const sx = x(n.start)
        const sy = n.string ? y(n.string) : y(guitar.tuning.length) + 25
        const ink = lit ? 'var(--accent)' : 'var(--text)'
        const width = n.duration * zoom
        const technique = (n.tentative ? '≈ ' : '') + (n.technique ?? '')
        return (
          <g className="nt-tab" data-note={n.id} key={n.id} transform={`translate(${sx} ${sy})`}>
            <title>
              {noteInfo(n)} ·{' '}
              {n.string ? 'Струна ' + n.string + ' · лад ' + n.fret : 'Нет доступной позиции'}
            </title>
            <path
              d={`M10 -4h${Math.max(0, width - 17)}`}
              stroke={ink}
              opacity=".55"
              strokeLinecap="round"
              strokeWidth="2"
            />
            <rect
              x={-10}
              y={-10}
              width={20}
              height={20}
              rx={4}
              fill={lit ? 'var(--nt-active)' : 'var(--panel)'}
            />
            <text
              x="0"
              y="5"
              textAnchor="middle"
              fill={lit ? 'var(--nt-accent-ink)' : 'var(--text)'}
              fontSize={n.string ? 15 : 11}
              fontWeight="500"
            >
              {n.string ? n.fret : label(n.pitch)}
            </text>
            {n.technique && (
              <text x="10" y="-8" fontSize="10" fill={ink}>
                {technique}
              </text>
            )}
          </g>
        )
      })}
    </>
  )
}
export function TabNames({ height, guitar }: Pick<NotationProps, 'height' | 'guitar'>) {
  return (
    <g>
      <rect width={KEYS} height={height} fill="var(--raised)" />
      {guitar.tuning
        .slice()
        .reverse()
        .map((p, i) => (
          <text
            key={i}
            fill="var(--text)"
            fontSize="12"
            textAnchor="middle"
            x={KEYS / 2}
            y={tabY(i + 1, guitar, height) + 4}
          >
            {label(p + guitar.capo)}
          </text>
        ))}
    </g>
  )
}

export const signatureWidth = (key: string) => Math.abs(signature(key)) * 11
export function Clef({
  height,
  bass,
  project,
}: Pick<NotationProps, 'height' | 'bass' | 'project'>) {
  const center = height / 2,
    sig = signature(project.key)
  const marks = sig > 0 ? [-4, -1, -5, -2, 1, -3, 0] : [0, -3, 1, -2, 2, -1, 3]
  const size = KEYS + signatureWidth(project.key) + 28
  const meter = (v: number) =>
    String(v)
      .split('')
      .map((v) => glyph(0xe080 + Number(v)))
      .join('')
  return (
    <g className="nt-clef" data-clef="1">
      <title>Сменить ключ</title>
      <rect width={size} height={height} fill="var(--panel)" />
      {[-2, -1, 0, 1, 2].map((i) => (
        <path key={i} d={`M4 ${center + i * lineGap}H${size}`} stroke="var(--muted)" />
      ))}
      <g className="nt-smufl" fontSize={lineGap * 4} fill="var(--text)">
        <text x={8} y={center + (bass ? -1 : 1) * lineGap}>
          {glyph(bass ? 0xe062 : 0xe050)}
        </text>
        {marks.slice(0, Math.abs(sig)).map((mark, i) => (
          <text key={i} x={47 + i * 11} y={center + ((mark + (bass ? 2 : 0)) * lineGap) / 2}>
            {glyph(sig > 0 ? 0xe262 : 0xe260)}
          </text>
        ))}
        <text x={size - 16} textAnchor="middle" y={center - lineGap}>
          {meter(project.meter)}
        </text>
        <text x={size - 16} textAnchor="middle" y={center + lineGap}>
          {meter(4)}
        </text>
      </g>
    </g>
  )
}

const values = [4, 2, 1, 0.5, 0.25, 0.125, 0.0625].flatMap((base, i) => [
  { base, value: base, flag: i - 2, dot: false, triplet: false },
  { base, value: base * 1.5, flag: i - 2, dot: true, triplet: false },
  { base, value: (base * 2) / 3, flag: i - 2, dot: false, triplet: true },
])
function nearest(beats: number) {
  return values.reduce((a, b) => (Math.abs(b.value - beats) < Math.abs(a.value - beats) ? b : a))
}
function dynamic(velocity: number) {
  return velocity < 33
    ? 0xe52b
    : velocity < 50
      ? 0xe520
      : velocity < 65
        ? 0xe52c
        : velocity < 82
          ? 0xe52d
          : velocity < 106
            ? 0xe522
            : 0xe52f
}

interface Fragment {
  n: Note
  start: number
  end: number
  chord: boolean
  offset: number
  head: boolean
  tail: boolean
  alter?: number
}
function measureGroups(notes: Note[], start: number, end: number, key: string) {
  const accidentals = new Map<number, number>()
  const defaults = keySpelling(key).accidental
  const parts: Fragment[] = []
  let previous = -Infinity,
    previousDegree = -Infinity,
    offset = 0
  for (const n of notes) {
    // Hide near-zero tied fragments at a bar line without modifying performance timing.
    const tolerance = Math.min(0.02, n.duration / 3)
    const boundary = (v: number) =>
      Math.abs(v - start) < tolerance ? start : Math.abs(v - end) < tolerance ? end : v
    const from = boundary(n.start),
      until = boundary(n.end)
    if (from >= end || until <= start) continue
    const t = Math.max(from, start)
    const chord = t - previous < 0.025
    const { degree, alter } = spelling(n.pitch, key)
    const changed = (accidentals.get(degree) ?? defaults[degree % 7]) !== alter
    accidentals.set(degree, alter)
    offset = chord && degree - previousDegree <= 1 && offset === 0 ? 1 : 0
    parts.push({
      n,
      start: t,
      end: Math.min(end, until),
      head: from >= start,
      tail: until <= end,
      chord,
      offset,
      alter: changed ? alter : undefined,
    })
    previous = t
    previousDegree = degree
  }
  return parts
}
export function Score({
  notes,
  x,
  height,
  project,
  bass,
  selected,
  active,
  leftTime,
  rightTime,
}: NotationProps) {
  const beat = 60 / project.bpm,
    bar = beat * project.meter
  const center = height / 2
  const output = []
  let lastDynamic = 0
  for (let b = Math.floor(leftTime / bar); b * bar < rightTime; b++) {
    const start = b * bar,
      end = (b + 1) * bar
    let through = start
    const parts = measureGroups(notes, start, end, project.key)
    let lastEdge = x(start) - 8
    function rest(to: number, padding = 18) {
      if ((to - through) / beat < 0.24 || x(to) - x(through) < 19) return
      const d = nearest((to - through) / beat)
      const before = x(to) - padding
      const after = Math.max(lastEdge + 10, x(through) - 10)
      if (after > before) return
      const midpoint = clamp(x((through + to) / 2), after, before)
      const whole = !parts.length || d.base === 4
      output.push(
        <g
          key={'r' + b + '-' + to}
          className="nt-smufl"
          fill="var(--muted)"
          fontSize={lineGap * 4}
          textAnchor="middle"
          transform={`translate(${midpoint} ${center})`}
        >
          <text y={whole ? -lineGap : 0}>{glyph(whole ? 0xe4e3 : 0xe4e5 + d.flag)}</text>
          {!whole && d.dot && (
            <text x="11" y={-lineGap / 2}>
              {glyph(0xe1e7)}
            </text>
          )}
        </g>,
      )
    }
    for (const { n, start: at, end: until, head, tail, chord, offset, alter } of parts) {
      rest(at, alter !== undefined && head ? 33 : 19)
      through = Math.max(through, until)
      const d = nearest((until - at) / beat)
      const sy = staffY(n.pitch, center, bass, project.key)
      const upper = sy < center
      const sx = x(at) + 12 * offset
      const color = selected.has(n.id) || active.has(n.id) ? 'var(--accent)' : 'var(--text)'
      const extra = Math.floor(Math.abs(sy - center) / lineGap) - 2
      const stemX = upper ? -6.65 : 6.65
      const stemY = (upper ? 1 : -1) * lineGap * 3.35
      lastEdge = Math.max(lastEdge, sx + (d.dot || d.flag > 0 ? 24 : 11))
      const currDynamic = dynamic(n.velocity)
      const showDynamic = head && !chord && lastDynamic !== currDynamic
      if (showDynamic) lastDynamic = currDynamic
      output.push(
        <g
          key={b + '-' + n.id}
          className="nt-score-note"
          data-note={n.id}
          transform={`translate(${sx} ${sy})`}
          fill={color}
        >
          <title>{noteInfo(n)}</title>
          {Array.from({ length: Math.max(0, extra) }, (_, i) => (
            <path
              key={i}
              d={`M-12 ${center - sy + (3 + i) * lineGap * (upper ? -1 : 1)}h24`}
              stroke={color}
            />
          ))}
          <g className="nt-smufl" fontSize={lineGap * 4}>
            {alter !== undefined && head && (
              <text x={-22 - offset * 13} y={0}>
                {glyph(0xe261 + alter)}
              </text>
            )}
            <text x={-7.5} y={0}>
              {glyph(d.base === 4 ? 0xe0a2 : d.base === 2 ? 0xe0a3 : 0xe0a4)}
            </text>
            {d.dot && (
              <text x={12} y={-3}>
                {glyph(0xe1e7)}
              </text>
            )}
            {d.base < 4 && <path d={`M${stemX} 0v${stemY}`} stroke={color} strokeWidth={1.5} />}
            {d.flag > 0 && (
              <text x={stemX - 0.7} y={stemY}>
                {glyph(0xe240 + (d.flag - 1) * 2 + (upper ? 1 : 0))}
              </text>
            )}
            {showDynamic && (
              <text x={-5} y={Math.max(35, center + 64 - sy)} fontSize={36}>
                {glyph(currDynamic)}
              </text>
            )}
          </g>
          {d.triplet && (
            <text x={2} y={upper ? -14 : stemY - 7} fontSize={11} fontStyle="italic">
              3
            </text>
          )}
          {!tail && (
            <path
              d={`M7 6 q${(x(until) - sx - 14) / 2} 14 ${x(until) - sx - 14} 0`}
              fill="none"
              stroke={color}
              strokeWidth="1.8"
            />
          )}
          <rect x="-10" y="-10" width={20} height={20} fill="transparent" />
        </g>,
      )
    }
    rest(end)
  }
  return (
    <>
      {[-2, -1, 0, 1, 2].map((i) => (
        <path key={i} d={`M0 ${center + i * lineGap}h9000`} stroke="var(--muted)" />
      ))}
      {output}
    </>
  )
}
