import { label, type Note } from '../core/model'
import { isBlack, isInScale, ROW, yPitch, pitchY, KEYS } from './geometry'

interface PianoProps {
  height: number
  top: number
  keyName: string
  active: Set<number>
}
export function Piano({ height, top, keyName, active }: PianoProps) {
  const rows = []
  for (let p = yPitch(top); p >= yPitch(top + height); p--) {
    const black = isBlack(p),
      y = pitchY(p) - top,
      lit = active.has(p)
    const octave = p % 12 === 0
    rows.push(
      <g key={p} transform={`translate(0 ${y})`}>
        <rect width="100%" height={ROW} fill={black ? 'var(--nt-black)' : 'var(--panel)'} />
        {isInScale(p, keyName) && (
          <rect width="100%" height={ROW} fill="var(--text)" opacity=".025" />
        )}
        <path d="M0 .5h9000" stroke="var(--line)" opacity={p % 12 === 11 ? 0.98 : 0.35} />
        {lit && <rect width="100%" height={ROW} fill="var(--accent)" opacity=".09" />}
        {octave && <circle cx={KEYS + 6} cy={ROW / 2} r={1.6} fill="var(--muted)" opacity=".4" />}
      </g>,
    )
  }
  return rows
}
export function Keys({ height, top, keyName, active }: PianoProps) {
  const rows = []
  for (let p = yPitch(top); p >= yPitch(top + height); p--) {
    const black = isBlack(p),
      y = pitchY(p) - top,
      lit = active.has(p),
      octave = p % 12 === 0
    rows.push(
      <g key={p} transform={`translate(0 ${y})`} data-key={p} className="nt-key">
        <title>{label(p)} · прослушать</title>
        <rect width={KEYS} height={ROW} fill="var(--nt-key)" />
        {black ? (
          <rect width={KEYS - 16} height={ROW - 1} fill="#242424" rx={2} />
        ) : (
          <path d={`M0 ${ROW - 0.5}h${KEYS}`} stroke="#111" opacity=".22" />
        )}
        <rect
          className="nt-key-hint"
          width={black ? KEYS - 16 : KEYS}
          height={ROW - 1}
          fill="var(--nt-active)"
          opacity={lit ? 1 : 0}
        />
        {isInScale(p, keyName) && (
          <circle cx={KEYS - 7} cy={ROW / 2} r="1.55" fill="#141414" opacity=".65" />
        )}
        <text
          x={black ? 12 : 19}
          y={ROW / 2 + 3.5}
          fill={lit ? 'var(--nt-accent-ink)' : black ? '#fff' : '#111'}
          fontSize={octave ? 12 : 10}
          fontWeight={octave ? 600 : 400}
          opacity={octave || lit ? 1 : 0.7}
        >
          {label(p)}
        </text>
      </g>,
    )
  }
  return (
    <g>
      <rect width={KEYS} height={height} fill="var(--panel)" />
      {rows}
    </g>
  )
}

export function noteInfo(n: Note) {
  return [
    label(n.pitch),
    n.start.toFixed(3) + ' с',
    n.duration.toFixed(3) + ' с',
    'V ' + n.velocity,
    n.confidence === null
      ? 'Без оценки уверенности'
      : 'Уверенность ' + Math.round(n.confidence * 100) + '%',
  ].join(' · ')
}
export type LaneProps = {
  notes: Note[]
  selected: Set<string>
  active: Set<string>
  x: (seconds: number) => number
  zoom: number
}
export function Blocks({
  notes,
  selected,
  active,
  x,
  zoom,
  height,
  top,
  ghost = false,
}: LaneProps & { height: number; top: number; ghost?: boolean }) {
  return notes.map((n) => {
    const y = pitchY(n.pitch) - top + 1.5
    if (y > height || y < -ROW) return null
    const width = Math.max(5, n.duration * zoom - 1.5)
    const selectedNote = !ghost && selected.has(n.id)
    const playing = !ghost && active.has(n.id)
    const weak = n.confidence !== null && n.confidence < 0.6
    const lit = selectedNote || playing
    const ink = lit ? 'var(--nt-accent-ink)' : 'var(--bg)'
    return (
      <g
        key={n.id}
        data-note={ghost ? undefined : n.id}
        className={ghost ? 'nt-ghost' : 'nt-block'}
        transform={`translate(${x(n.start)} ${y})`}
      >
        <title>{noteInfo(n)}</title>
        <rect
          width={width}
          height={ROW - 3}
          rx="3"
          fill={ghost ? 'var(--muted)' : lit ? 'var(--nt-active)' : 'var(--text)'}
          opacity={lit ? 1 : weak ? 0.7 : 0.93}
          stroke={lit ? 'var(--text)' : undefined}
        />
        {selectedNote && (
          <rect
            x={1.5}
            y={1.5}
            width={width - 3}
            height={ROW - 6}
            fill="none"
            stroke={ink}
            opacity=".7"
            rx={1.5}
          />
        )}
        {weak && !ghost && (
          <rect
            x={1}
            y={1}
            width={width - 2}
            height={ROW - 5}
            rx={2}
            fill="none"
            stroke={ink}
            strokeDasharray="2 2"
          />
        )}
        {!ghost && width >= 31 && (
          <text x={5} y={12.5} fill={ink} fontSize={10}>
            {label(n.pitch)}
          </text>
        )}
        {!ghost && width >= 20 && (
          <path d={`M${width - 5} 6v6`} stroke={ink} opacity=".53" strokeWidth={1.5} />
        )}
        {!ghost && (
          <rect
            data-resize={n.id}
            className="nt-resize"
            x={Math.max(1, width - Math.min(width * 0.35, 9))}
            width={Math.min(width * 0.35, 9)}
            height={ROW - 3}
            fill="transparent"
          />
        )}
      </g>
    )
  })
}

export function Velocities({ notes, selected, active, x, height }: LaneProps & { height: number }) {
  return (
    <g>
      <rect width="100%" height={height} fill="var(--panel)" />
      {[0.25, 0.5, 0.75].map((y) => (
        <path key={y} d={`M0 ${height * y}h9000`} stroke="var(--line)" strokeDasharray="2 5" />
      ))}
      {notes.map((n) => {
        const y = height - 6 - ((height - 14) * n.velocity) / 127
        const lit = selected.has(n.id) || active.has(n.id)
        return (
          <g
            key={n.id}
            transform={`translate(${x(n.start) + 3} ${y})`}
            data-velocity={n.id}
            className="nt-velocity"
            fill={lit ? 'var(--accent)' : 'var(--text)'}
          >
            <title>
              {label(n.pitch)} · Сила удара {n.velocity}
            </title>
            <rect x={-1.5} y={0} width={3} height={height - y - 6} opacity={lit ? 1 : 0.6} />
            <circle r={3.5} />
            <rect x={-5} y={-5} width={10} height={height - y} fill="transparent" />
          </g>
        )
      })}
    </g>
  )
}
