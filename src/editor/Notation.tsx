import '@fontsource/bravura/symbols.css'
import { lowerStaff } from '../music/staff'
import {
  barQuarters,
  clamp,
  label,
  type Track,
  type Guitar,
  type Note,
  type Project,
} from '../core/model'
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
  centers: number[]
  splitPitch?: number
  starts?: Map<string, number>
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

export const barInset = 22
export const signatureWidth = (key: string) => Math.abs(signature(key)) * 13
// Reserve space for ledger lines above and below both staves. Use the whole
// track so vertical positions do not jump when the viewport scrolls.
export function staffGeometry(track: Track, key: string, mode: NonNullable<Track['staffMode']>) {
  const grand = mode === 'grand'
  const above = [76, 76],
    below = [78, 78]
  for (const n of track.notes) {
    const lane = grand && lowerStaff(n, track.splitPitch) ? 1 : 0
    const y = staffY(n.pitch, 0, mode === 'bass' || lane === 1, key)
    above[lane] = Math.max(above[lane], 24 - y)
    below[lane] = Math.max(below[lane], y + 32)
  }
  const centers = [above[0]]
  if (grand) centers.push(above[0] + below[0] + above[1])
  return { centers, height: centers.at(-1)! + below[centers.length - 1] }
}
export function Clef({ height, bass, project, centers }: NotationProps) {
  const sig = signature(project.key)
  const marks = sig > 0 ? [-4, -1, -5, -2, 1, -3, 0] : [0, -3, 1, -2, 2, -1, 3]
  const grand = centers.length === 2
  const dx = grand ? 19 : 0
  const size = KEYS + signatureWidth(project.key) + 35
  const meter = (v: number) =>
    String(v)
      .split('')
      .map((v) => glyph(0xe080 + Number(v)))
      .join('')
  return (
    <g className="nt-clef" data-clef="1">
      <title>Сменить ключи · скрипичный, басовый или оба</title>
      <rect width={size + dx} height={height} fill="var(--panel)" />
      {grand && (
        <g
          transform={`translate(0 ${centers[0] - 26}) scale(1 ${(centers[1] - centers[0] + 52) / 200})`}
        >
          <path
            d="M17 0 C-4 14 29 86 3 100 C29 114 -4 186 17 200 C4 173 35 116 6 100 C35 84 4 27 17 0 Z"
            fill="var(--text)"
          />
          <path d="M19 0V200" stroke="var(--muted)" />
        </g>
      )}
      {centers.map((center, i) => {
        const low = bass || i === 1
        return (
          <g key={i} data-sign={low ? 'F' : 'G'} transform={`translate(${dx} ${center})`}>
            {[-2, -1, 0, 1, 2].map((n) => (
              <path key={n} d={`M0 ${n * lineGap}H${size}`} stroke="var(--muted)" />
            ))}
            <g className="nt-smufl" fontSize={lineGap * 4} fill="var(--text)">
              <text x={8} y={(low ? -1 : 1) * lineGap}>
                {glyph(low ? 0xe062 : 0xe050)}
              </text>
              {marks.slice(0, Math.abs(sig)).map((mark, j) => (
                <text key={j} x={47 + j * 13} y={((mark + (low ? 2 : 0)) * lineGap) / 2}>
                  {glyph(sig > 0 ? 0xe262 : 0xe260)}
                </text>
              ))}
              <text x={size - 21} textAnchor="middle" y={-lineGap}>
                {meter(project.meter)}
              </text>
              <text x={size - 21} textAnchor="middle" y={lineGap}>
                {meter(project.beatType ?? 4)}
              </text>
            </g>
          </g>
        )
      })}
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
  head: boolean
  tail: boolean
  degree: number
  alter?: number
}

// Cluster by the same onset used for the time axis, then sort each chord
// vertically, including held notes that cross a measure boundary.
function measureGroups(
  notes: Note[],
  start: number,
  end: number,
  key: string,
  starts?: Map<string, number>,
) {
  const accidentals = new Map<number, number>()
  const defaults = keySpelling(key).accidental
  const parts: Fragment[] = []
  for (const n of notes) {
    const from = starts?.get(n.id) ?? n.start
    if (from >= end - 1e-8 || n.end <= start + 1e-8) continue
    const { degree } = spelling(n.pitch, key)
    parts.push({
      n,
      start: Math.max(from, start),
      end: Math.min(end, n.end),
      head: from >= start - 1e-8,
      tail: n.end <= end + 1e-8,
      degree,
    })
  }
  parts.sort((a, b) => a.start - b.start || a.n.pitch - b.n.pitch)
  const groups: Fragment[][] = []
  for (const part of parts) {
    const { degree, alter } = spelling(part.n.pitch, key)
    if (part.head && (accidentals.get(degree) ?? defaults[degree % 7]) !== alter) part.alter = alter
    accidentals.set(degree, alter)
    const last = groups.at(-1)
    if (last && Math.abs(part.start - last[0].start) < 1e-8) last.push(part)
    else groups.push([part])
  }
  return groups
}

export function Score(props: NotationProps) {
  const { centers, notes, splitPitch } = props
  return (
    <>
      {centers.map((center, i) => (
        <Staff
          key={i}
          {...props}
          center={center}
          bass={i === 1 || props.bass}
          notes={
            centers.length === 1
              ? notes
              : notes.filter((n) => lowerStaff(n, splitPitch) === (i === 1))
          }
        />
      ))}
    </>
  )
}
function Staff({
  notes,
  x,
  project,
  bass,
  selected,
  active,
  leftTime,
  rightTime,
  center,
  starts,
  centers,
}: NotationProps & { center: number }) {
  const beat = 60 / project.bpm,
    bar = beat * barQuarters(project)
  const output = []
  let lastDynamic = 0
  for (let b = Math.floor(leftTime / bar); b * bar < rightTime; b++) {
    const start = b * bar,
      end = (b + 1) * bar
    const groups = measureGroups(notes, start, end, project.key, starts)
    let through = start,
      lastEdge = x(start) - 8
    function rest(to: number, padding = 15) {
      if ((to - through) / beat < 0.24) return
      const d = nearest((to - through) / beat)
      const before = x(to) - padding,
        after = Math.max(lastEdge + 15, x(through) + 8)
      if (after > before) return
      const midpoint = clamp(x((through + to) / 2), after, before)
      const whole = !groups.length || d.base === 4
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
    for (const group of groups) {
      const at = group[0].start
      const positions = group.map(({ n }) => staffY(n.pitch, center, bass, project.key))
      const bottom = positions[0],
        top = positions.at(-1)!
      const down = (top + bottom) / 2 < center
      const base = x(at)
      const direction = down ? -1 : 1
      const offsets = group.map(() => 0)
      const wide = group.some((part) => nearest((part.end - at) / beat).base === 4)
      const occupied: number[] = []
      const order = group.map((_, i) => i)
      if (down) order.reverse()
      for (const i of order) {
        let col = 0
        while (occupied[col] !== undefined && Math.abs(occupied[col] - positions[i]) < lineGap)
          col++
        offsets[i] = direction * col * (wide ? 22 : 16)
        occupied[col] = positions[i]
      }
      const leftEdge = Math.min(...offsets),
        rightEdge = Math.max(...offsets)
      const columns: number[] = []
      const accidentalX = group.map((part, i) => {
        if (part.alter === undefined) return 0
        let col = 0
        while (columns[col] !== undefined && Math.abs(columns[col] - positions[i]) < 34) col++
        columns[col] = positions[i]
        return leftEdge - 23 - col * 14
      })
      rest(at, 22 - Math.min(leftEdge, ...accidentalX))
      let shortest = Infinity
      for (const part of group) {
        through = Math.max(through, part.end)
        shortest = Math.min(shortest, part.end - at)
      }
      const d = nearest(shortest / beat)
      const stemX = base + direction * 7.4
      const stemEnd = down ? bottom + 39 : top - 39
      const stemStart = down ? top : bottom
      const lit = group.some((p) => selected.has(p.n.id) || active.has(p.n.id))
      const ink = lit ? 'var(--accent)' : 'var(--text)'
      const eventKey = b + '-' + group[0].n.id
      lastEdge = base + rightEdge + (d.flag > 0 || d.dot ? 24 : 11)
      const currDynamic = dynamic(group[0].n.velocity)
      const showDynamic =
        centers.length === 1 &&
        group[0].head &&
        lastDynamic !== currDynamic &&
        bottom <= center + 39
      if (showDynamic) lastDynamic = currDynamic
      output.push(
        <g key={'s' + eventKey} pointerEvents="none" fill={ink}>
          {d.base < 4 && (
            <path d={`M${stemX} ${stemStart}V${stemEnd}`} stroke={ink} strokeWidth={1.5} />
          )}
          {d.flag > 0 && (
            <text className="nt-smufl" fontSize={lineGap * 4} x={stemX - 0.7} y={stemEnd}>
              {glyph(0xe240 + (d.flag - 1) * 2 + (down ? 1 : 0))}
            </text>
          )}
          {d.triplet && Math.abs(shortest / beat - d.value) < 0.005 && (
            <text x={base} y={Math.min(top, stemEnd) - 12} fontSize={11} fontStyle="italic">
              3
            </text>
          )}
          {showDynamic && (
            <text className="nt-smufl" x={base - 5} y={center + 66} fontSize={36}>
              {glyph(currDynamic)}
            </text>
          )}
        </g>,
      )
      group.forEach(({ n, end: until, tail, alter }, i) => {
        const sy = positions[i],
          sx = base + offsets[i]
        const color = selected.has(n.id) || active.has(n.id) ? 'var(--accent)' : 'var(--text)'
        const extra = Math.floor(Math.abs(sy - center) / lineGap) - 2
        const tie = x(until) - sx - 16
        const value = nearest((until - at) / beat)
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
                d={`M-12 ${center - sy + (3 + i) * lineGap * (sy < center ? -1 : 1)}h24`}
                stroke={color}
              />
            ))}
            <g className="nt-smufl" fontSize={lineGap * 4}>
              {alter !== undefined && (
                <text className="nt-accidental" x={accidentalX[i] - offsets[i]} y={0}>
                  {glyph(0xe261 + alter)}
                </text>
              )}
              <text className="nt-head" x={value.base === 4 ? -11 : -7.5} y={0}>
                {glyph(value.base === 4 ? 0xe0a2 : value.base === 2 ? 0xe0a3 : 0xe0a4)}
              </text>
              {value.dot && (
                <text x={rightEdge - offsets[i] + 12} y={-3}>
                  {glyph(0xe1e7)}
                </text>
              )}
            </g>
            {!tail && tie > 8 && (
              <path
                d={`M8 ${direction * 6} q${tie / 2} ${direction * 10} ${tie} 0`}
                fill="none"
                stroke={color}
                strokeWidth="1.5"
                pointerEvents="none"
              />
            )}
            <rect x="-8" y="-6" width="16" height="12" fill="transparent" />
          </g>,
        )
      })
    }
    rest(end, barInset + 10)
  }
  return (
    <g data-staff={bass ? 'bass' : 'treble'}>
      {[-2, -1, 0, 1, 2].map((i) => (
        <path key={i} d={`M0 ${center + i * lineGap}h9000`} stroke="var(--muted)" />
      ))}
      {output}
    </g>
  )
}
