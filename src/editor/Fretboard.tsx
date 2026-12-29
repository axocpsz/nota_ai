import { useMemo } from 'react'
import { label, note, snap, type Note } from '../core/model'
import type { EditorProps } from '../core/editor'
import { fretEdges, stringPitch } from './geometry'

export default function Fretboard({
  track,
  vertical,
  leftHand,
  preview,
  time,
  selected,
  step,
  edit,
  project,
  held,
}: EditorProps & { held: Note[] }) {
  const { guitar } = track
  const frets = Math.max(0, guitar.frets - guitar.capo),
    count = guitar.tuning.length
  const edges = fretEdges(frets)
  const width = Math.max(650, frets * 36),
    height = count * 21 + 31
  const strung = width - 59
  const fretX = (f: number) => {
    const x = f < 0 ? 4 : 45 + edges[f] * strung
    return leftHand ? width - x : x
  }
  const sx = vertical ? height : width,
    sy = vertical ? width : height
  const picked = useMemo(() => {
    const set = new Set(selected)
    return set.size ? track.notes.filter((n) => set.has(n.id)) : []
  }, [track.notes, selected])
  const marks = useMemo(() => new Set(picked.map((n) => n.string + '-' + n.fret)), [picked])
  function place(string: number, fret: number) {
    const pitch = stringPitch(guitar, string, fret)
    if (pitch > 127) return
    const start = Math.max(0, snap(time, step))
    const reposition = picked.length === 1 && picked[0].pitch === pitch
    const next = note(
      reposition
        ? { ...picked[0], string, fret, pinned: true }
        : {
            pitch,
            start,
            end: start + (step || 60 / project.bpm),
            velocity: 90,
            confidence: null,
            string,
            fret,
            pinned: true,
          },
      track.id,
    )
    if (
      track.notes.some(
        (n) => n.id !== next.id && n.string === string && n.end > next.start && n.start < next.end,
      )
    )
      return
    edit(
      reposition ? track.notes.map((n) => (n.id === next.id ? next : n)) : [...track.notes, next],
      [next.id],
    )
  }
  return (
    <div className={`nt-neck ${vertical ? 'nt-neck-vertical' : ''}`}>
      <svg
        viewBox={`0 0 ${sx} ${sy}`}
        style={vertical ? { minHeight: width * 0.78 } : { minWidth: width * 0.78 }}
        aria-label="Гитарный гриф"
      >
        <title>Гриф · Щелчок для прослушивания, двойной щелчок для ввода или смены позиции</title>
        <g transform={vertical ? `translate(${height} 0)rotate(90)` : undefined}>
          {edges.map((_, f) => {
            const x = fretX(f),
              cx = (fretX(f - 1) + x) / 2
            const marker = (f + guitar.capo) % 12
            const dots =
              f === 0 ? [] : marker === 0 ? [-0.21, 0.21] : [3, 5, 7, 9].includes(marker) ? [0] : []
            return (
              <g key={f}>
                <path
                  d={`M${x} 3v${count * 21}`}
                  stroke={f === 0 ? 'var(--text)' : 'var(--muted)'}
                  strokeWidth={f === 0 ? 3 : 1.2}
                  opacity={f === 0 ? 0.85 : 0.6}
                />
                {dots.map((d) => (
                  <circle
                    key={d}
                    cx={cx}
                    cy={3 + count * 21 * (0.5 + d)}
                    r="3"
                    fill="var(--muted)"
                    opacity=".55"
                  />
                ))}
                <text
                  className="nt-fret-num"
                  transform={`translate(${cx} ${height - 10})rotate(${vertical ? -90 : 0})`}
                  y={3}
                >
                  {f}
                </text>
              </g>
            )
          })}
          {guitar.tuning.map((_, i) => {
            const s = i + 1,
              y = i * 21 + 14
            return (
              <g key={s}>
                <path
                  d={`M${fretX(0)} ${y}H${fretX(frets)}`}
                  stroke="var(--text)"
                  strokeWidth={0.7 + i * 0.24}
                  opacity=".53"
                />
                {edges.map((_, f) => {
                  const left = fretX(f - 1),
                    right = fretX(f),
                    cx = (left + right) / 2
                  const pitch = stringPitch(guitar, s, f)
                  const lit = held.some((n) => n.string === s && n.fret === f)
                  const selectedPos = marks.has(s + '-' + f)
                  const alt = picked.length === 1 && picked[0].pitch === pitch && !selectedPos
                  const marked = lit || selectedPos
                  const ink = lit
                    ? 'var(--nt-accent-ink)'
                    : selectedPos
                      ? 'var(--bg)'
                      : 'var(--text)'
                  if (pitch > 127) return null
                  return (
                    <g
                      key={f}
                      className="nt-stop"
                      data-position={s + '-' + f}
                      onClick={() => preview(pitch)}
                      onDoubleClick={() => place(s, f)}
                    >
                      <title>
                        {label(pitch)} · струна {s}, лад {f} · двойной щелчок для ввода
                      </title>
                      <rect
                        x={Math.min(left, right)}
                        y={y - 10.5}
                        width={Math.abs(right - left)}
                        height={21}
                        fill="transparent"
                      />
                      <g
                        className={marked || !f || alt ? '' : 'nt-stop-hover'}
                        transform={`translate(${cx} ${y})rotate(${vertical ? -90 : 0})`}
                        pointerEvents="none"
                      >
                        {(marked || !!f) && (
                          <circle
                            r={9.8}
                            fill={
                              lit
                                ? 'var(--nt-active)'
                                : selectedPos
                                  ? 'var(--text)'
                                  : 'var(--raised)'
                            }
                            stroke={alt ? 'var(--muted)' : undefined}
                          />
                        )}
                        <text
                          textAnchor="middle"
                          fill={ink}
                          y={3.5}
                          fontSize={marked || f ? 9 : 11}
                        >
                          {f || marked ? label(pitch).replace(/-?\d+$/, '') : label(pitch)}
                        </text>
                      </g>
                    </g>
                  )
                })}
              </g>
            )
          })}
        </g>
      </svg>
    </div>
  )
}
