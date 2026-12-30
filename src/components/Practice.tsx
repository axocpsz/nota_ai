import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { Maximize2, Minimize2, Palette, Piano } from 'lucide-react'
import {
  barQuarters,
  clamp,
  label,
  pitches,
  type Note,
  type Project,
  type Track,
} from '../core/model'
import { indexNotes, isBlack, rulerTicks } from '../editor/geometry'
import { lowerStaff } from '../music/staff'
import '../styles/practice.css'

type Props = {
  track: Track
  project: Project
  time: number
  seek: (seconds: number) => void
  preview: (pitch: number) => void
  expanded: boolean
  toggle: () => void
}
type Range = 'piano' | 'part' | 'midi'
type Hand = 'left' | 'right'
type Key = { pitch: number; black: boolean; center: number; width: number }
const GUTTER = 32

// The two layers use the same normalized positions. Black keys sit on
// boundaries between white keys, not at equal semitone distances.
export function practiceKeys(notes: readonly Note[], range: Range) {
  let first = 21
  let last = 108
  if (range === 'midi') {
    first = 0
    last = 127
  } else if (range === 'part' && notes.length) {
    let lo = 127
    let hi = 0
    for (const n of notes) {
      lo = Math.min(lo, n.pitch)
      hi = Math.max(hi, n.pitch)
    }
    const span = Math.max(28, hi - lo + 6)
    first = Math.max(0, Math.floor((lo + hi - span) / 2))
    last = Math.min(127, first + span)
    first = Math.max(0, last - span)
    if (isBlack(first)) first--
    if (isBlack(last)) last++
  }
  let whites = 0
  const keys: Key[] = []
  for (let pitch = first; pitch <= last; pitch++) {
    const black = isBlack(pitch)
    keys.push({ pitch, black, center: whites + (black ? 0 : 0.5), width: black ? 0.62 : 1 })
    if (!black) whites++
  }
  for (const key of keys) {
    key.center /= whites
    key.width /= whites
  }
  return { keys, first, last, whites }
}
type Layout = ReturnType<typeof practiceKeys>

export function practiceWindow(start: number, end: number, now: number, span: number) {
  if (end <= now || start >= now + span) return undefined
  return {
    top: Math.max(0, 1 - (end - now) / span),
    bottom: Math.min(1, 1 - (start - now) / span),
    active: start <= now,
  }
}

const guides = (k: Key) => k.pitch % 12 === 0 || k.pitch % 12 === 5

const LaneGrid = memo(function LaneGrid({ layout }: { layout: Layout }) {
  return (
    <svg className="pr-grid" width="100%" height="100%" aria-hidden>
      {layout.keys.map((k) =>
        k.black ? (
          <rect
            key={k.pitch}
            x={(k.center - k.width / 2) * 100 + '%'}
            width={k.width * 100 + '%'}
            height="100%"
            fill="var(--pr-shade)"
          />
        ) : guides(k) ? (
          <line
            key={k.pitch}
            x1={(k.center - k.width / 2) * 100 + '%'}
            x2={(k.center - k.width / 2) * 100 + '%'}
            y2="100%"
            stroke="var(--line)"
            opacity={k.pitch % 12 ? 0.35 : 0.85}
          />
        ) : null,
      )}
    </svg>
  )
})

const Keyboard = memo(function Keyboard({
  layout,
  held,
  preview,
  unit,
}: {
  layout: Layout
  held: string
  preview: Props['preview']
  unit: number
}) {
  const [focus, setFocus] = useState(60)
  const current = clamp(focus, layout.first, layout.last)
  function navigate(e: KeyboardEvent<HTMLButtonElement>, pitch: number) {
    const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 12, ArrowDown: -12 }[e.key]
    if (!delta && e.key !== ' ') return
    e.stopPropagation()
    if (!delta) return
    e.preventDefault()
    const to = clamp(pitch + delta, layout.first, layout.last)
    e.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>('[data-key="' + to + '"]')
      ?.focus()
  }
  return (
    <div className="pr-keys" role="group" aria-label="Клавиатура фортепиано">
      {layout.keys.map((k) => {
        const name = label(k.pitch)
        const side = held.includes(':' + k.pitch + 'L')
          ? 'left'
          : held.includes(':' + k.pitch + 'R')
            ? 'right'
            : undefined
        return (
          <button
            key={k.pitch}
            type="button"
            className={k.black ? 'pr-black' : 'pr-white'}
            data-key={k.pitch}
            data-hand={side}
            title={name + ' · Прослушать'}
            aria-label={name}
            tabIndex={current === k.pitch ? 0 : -1}
            onFocus={() => setFocus(k.pitch)}
            onKeyDown={(e) => navigate(e, k.pitch)}
            onPointerDown={(e) => {
              if (e.button === 0) preview(k.pitch)
            }}
            onClick={(e) => {
              if (e.detail === 0) preview(k.pitch)
            }}
            style={{
              left: (k.center - k.width / 2) * 100 + '%',
              width: k.width * 100 + '%',
            }}
          >
            {!k.black && (k.pitch % 12 === 0 || unit > 36) ? name : ''}
            {side && <i aria-hidden />}
          </button>
        )
      })}
    </div>
  )
})

const palettes = ['Синяя и мятная', 'Мятная и синяя', 'Монохромная']
export function Practice({ track, project, time, seek, preview, expanded, toggle }: Props) {
  const [hands, show] = useState<Hand | 'both'>('both')
  const [palette, color] = useState(0)
  const [range, setRange] = useState<Range>('piano')
  const [look, setLook] = useState(0)
  const field = useRef<HTMLDivElement>(null)
  const [{ width, height }, resize] = useState({ width: 0, height: 0 })
  const drag = useRef<{ y: number; time: number; start?: number; moved: boolean } | undefined>(
    undefined,
  )
  useLayoutEffect(() => {
    const div = field.current!
    const measure = () => {
      const w = div.clientWidth,
        h = div.clientHeight
      resize((s) => (s.width === w && s.height === h ? s : { width: w, height: h }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(div)
    measure()
    return () => observer.disconnect()
  }, [])
  const layout = useMemo(() => practiceKeys(track.notes, range), [track.notes, range])
  const index = useMemo(() => indexNotes(track.notes), [track.notes])
  const outside = useMemo(
    () => track.notes.some((n) => n.pitch < layout.first || n.pitch > layout.last),
    [layout, track.notes],
  )
  const seconds = look || clamp(height / 72, 1.5, 6)
  const fieldWidth = Math.max(1, width - GUTTER)
  const unit = fieldWidth / layout.whites
  const beat = ((60 / project.bpm) * 4) / (project.beatType ?? 4)
  const bar = (barQuarters(project) * 60) / project.bpm
  const ticks = rulerTicks(time, time + seconds, height / seconds, 60 / beat, project.meter, 0)
  const events = index(time, time + seconds)
  const pressed = new Map<number, Hand>()
  const blocks = []
  for (const n of events) {
    const key = layout.keys[n.pitch - layout.first]
    if (!key) continue
    const hand: Hand = lowerStaff(n, track.splitPitch) ? 'left' : 'right'
    if (hands !== 'both' && hands !== hand) continue
    const pos = practiceWindow(n.start, n.end, time, seconds)
    if (!pos) continue
    if (pos.active) pressed.set(n.pitch, hand)
    const w = Math.max(3, unit * (key.black ? 0.55 : 0.8) - 1)
    const y = pos.top * height
    const h = Math.max(2, (pos.bottom - pos.top) * height - (pos.active ? 0 : 1.5))
    const text = w >= 23 ? label(n.pitch) : pitches[n.pitch % 12]
    const size = Math.min(11, (w - 1) / (text.length * 0.64))
    blocks.push(
      <g
        key={n.id}
        data-note={n.id}
        data-start={n.start}
        data-hand={hand}
        className={'pr-block' + (pos.active ? ' pr-held' : '')}
        transform={'translate(' + (GUTTER + key.center * fieldWidth) + ' ' + y + ')'}
      >
        <title>
          {label(n.pitch)} · {hand === 'left' ? 'Левая' : 'Правая'} · {n.start.toFixed(2)} с
        </title>
        <rect x={-w / 2} width={w} height={h} rx={Math.min(4, w * 0.28, h * 0.28)} />
        {size >= 7 && h >= size + 4 && (
          <text y={h - 3.5} fontSize={size} textAnchor="middle">
            {text}
          </text>
        )}
      </g>,
    )
  }
  const held = [...pressed]
    .map(([pitch, side]) => ':' + pitch + (side === 'left' ? 'L' : 'R'))
    .join('')
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const dy = e.clientY - d.y
    if (Math.abs(dy) > 3) d.moved = true
    if (d.moved) seek(Math.max(0, d.time + (dy * seconds) / Math.max(1, height)))
  }
  const changeHand = (hand: Hand) => {
    show((current) => (current === 'both' ? (hand === 'left' ? 'right' : 'left') : 'both'))
  }
  return (
    <section className="practice" aria-label="Падающие ноты" data-palette={palette}>
      <div className="pr-controls">
        <Piano aria-hidden />
        <span className="pr-name">Падающие ноты</span>
        <div className="pr-hands" role="group" aria-label="Показывать руки">
          {(['left', 'right'] as const).map((hand) => (
            <button
              type="button"
              key={hand}
              data-hand={hand}
              aria-pressed={hands === 'both' || hands === hand}
              title={(hand === 'left' ? 'Левая рука' : 'Правая рука') + ' · Только отображение'}
              onClick={() => changeHand(hand)}
            >
              <i aria-hidden />
              {hand === 'left' ? 'Левая' : 'Правая'}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="pr-palette"
          aria-label="Сменить цвета рук"
          title={'Цвета рук · ' + palettes[palette]}
          onClick={() => color((p) => (p + 1) % palettes.length)}
        >
          <Palette />
        </button>
        <div className="grow" />
        {outside && (
          <button
            type="button"
            className="pr-outside"
            title="Есть ноты вне клавиатуры. Показать весь диапазон MIDI"
            onClick={() => setRange('midi')}
          >
            ±
          </button>
        )}
        <select
          value={range}
          onChange={(e) => setRange(e.target.value as Range)}
          aria-label="Диапазон клавиатуры"
          title="Диапазон клавиатуры"
        >
          <option value="piano">88 клавиш</option>
          <option value="part">По партии</option>
          <option value="midi">MIDI 128</option>
        </select>
        <select
          value={look}
          onChange={(e) => setLook(+e.target.value)}
          aria-label="Обзор вперёд"
          title="Обзор вперёд"
        >
          <option value={0}>Авто</option>
          {[2, 4, 8].map((t) => (
            <option key={t} value={t}>
              {t} с
            </option>
          ))}
        </select>
        <button
          type="button"
          title={expanded ? 'Свернуть режим разучивания' : 'Развернуть режим разучивания'}
          onClick={toggle}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div
        className="pr-field"
        ref={field}
        tabIndex={0}
        role="group"
        aria-label="Перемотка по нотам"
        title="Щелчок — перейти. Протяните вниз — вперёд, вверх — назад."
        onKeyDown={(e) => {
          if (!['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return
          e.stopPropagation()
          e.preventDefault()
          const sign = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
          seek(Math.max(0, time + sign * (e.shiftKey ? bar : beat)))
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return
          const at = (e.target as Element).closest<SVGGElement>('[data-start]')?.dataset.start
          drag.current = {
            y: e.clientY,
            time,
            start: at === undefined ? undefined : Number(at),
            moved: false,
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={scrub}
        onPointerUp={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const d = drag.current
          if (d && !d.moved) {
            const dy = e.currentTarget.getBoundingClientRect().bottom - e.clientY
            seek(d.start ?? d.time + clamp(dy / Math.max(1, height), 0, 1) * seconds)
          }
          drag.current = undefined
        }}
        onLostPointerCapture={() => {
          drag.current = undefined
        }}
      >
        <LaneGrid layout={layout} />
        <svg className="pr-events" width="100%" height="100%">
          {ticks.map((t) => {
            const y = height * (1 - (t.seconds - time) / seconds)
            return (
              <g key={t.seconds} transform={'translate(0 ' + y + ')'}>
                <line
                  x1={GUTTER}
                  x2="100%"
                  stroke="var(--line)"
                  opacity={t.major ? 1 : 0.52}
                  strokeDasharray={t.major ? undefined : '3 4'}
                />
                {t.show && y > 8 && (
                  <text
                    x={GUTTER - 6}
                    y={Math.min(3, height - y - 3)}
                    fontSize={10}
                    textAnchor="end"
                    fill="var(--muted)"
                  >
                    {String(t.bar).padStart(2, '0')}
                  </text>
                )}
              </g>
            )
          })}
          {blocks}
        </svg>
      </div>
      <Keyboard layout={layout} held={held} preview={preview} unit={unit} />
    </section>
  )
}
