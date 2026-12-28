import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import type { EditorProps } from '../core/editor'
import { clamp, note, snap, type Note } from '../core/model'
import {
  editSelection,
  indexNotes,
  KEYS,
  pitchY,
  ROW,
  ROWS,
  RULER,
  rulerTicks,
  stringPitch,
  VELOCITY,
  yPitch,
} from './geometry'
import { Blocks, Keys, Piano, Velocities } from './Piano'
import { Clef, Score, signatureWidth, staffPitch, Tab, tabString, TabNames } from './Notation'
import Fretboard from './Fretboard'
import { positions } from '../music/guitar'
import './editor.css'

type Position = { x: number; y: number; seconds: number; pitch: number; string: number }
type Action = { start: Position; ids: Set<string>; moved: boolean } & (
  { kind: 'box' } | { kind: 'seek' } | { kind: 'move' | 'resize' | 'velocity'; source: Note }
)
type Box = { x: number; y: number; w: number; h: number }
const attribute = (e: MouseEvent, key: string) =>
  (e.target as Element).closest('[' + key + ']')?.getAttribute(key)

export default function Editor(props: EditorProps) {
  const {
    track,
    view,
    zoom,
    setZoom,
    step,
    project,
    selected,
    select,
    time,
    duration,
    seek,
    edit,
    preview,
    playing,
  } = props
  const roll = view === 'roll',
    tabs = view === 'tabs',
    score = view === 'score'
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const viewportRef = useRef<HTMLDivElement>(null)
  const [origin, setOrigin] = useState({ left: 0, top: 0 })
  const [box, setBox] = useState<Box>()
  const [draft, setDraft] = useState<Note[]>()
  const [clef, setClef] = useState<boolean>()
  const [velocity, setVelocity] = useState(true)
  const [hint, setHint] = useState('')
  const drag = useRef<Action | undefined>(undefined)
  const all = track.notes
  const rows = useMemo(() => indexNotes(all), [all])
  const byId = useMemo(() => new Map(all.map((n) => [n.id, n])), [all])
  const pitchCenter = useMemo(
    () => (all.length ? Math.round(all.reduce((sum, n) => sum + n.pitch, 0) / all.length) : 64),
    [all],
  )
  const bass = clef ?? pitchCenter < 59
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const ghosts = useMemo(
    () =>
      indexNotes(
        props.ghost ? project.tracks.filter((t) => t.id !== track.id).flatMap((t) => t.notes) : [],
      ),
    [props.ghost, project.tracks, track.id],
  )
  const meterTime = (60 / project.bpm) * project.meter
  const { width, height } = viewport
  const velocityHeight =
    roll && velocity && height > 170 ? Math.min(VELOCITY, Math.floor(height * 0.23)) : 0
  const bodyHeight = Math.max(1, height - RULER - velocityHeight)
  const layoutHeight = roll
    ? ROWS * ROW
    : Math.max(bodyHeight, tabs ? track.guitar.tuning.length * 18 + 66 : 238)
  const leftMargin = score ? KEYS + signatureWidth(project.key) + 51 : tabs ? KEYS + 14 : KEYS
  const extent = Math.max(duration + meterTime, 8 * meterTime)
  const sheetWidth = Math.max(width, Math.ceil(leftMargin + extent * zoom))
  // Chromium limits the width of one scrollable element. Map a shorter
  // scrollbar to the logical timeline for multi-hour recordings at 800 px/s.
  const scrollWidth = Math.min(sheetWidth, 16000000)
  const ratio = sheetWidth > scrollWidth ? (sheetWidth - width) / (scrollWidth - width) : 1
  const top = origin.top
  const left = origin.left * ratio
  const x = (t: number) => leftMargin + t * zoom - left
  const leftTime = Math.max(0, (left - 34) / zoom)
  const rightTime = Math.max(leftTime, (left + width - leftMargin + 34) / zoom)
  const from = score ? Math.floor(leftTime / meterTime) * meterTime : leftTime
  const to = score ? Math.ceil(rightTime / meterTime) * meterTime : rightTime
  const visible = useMemo(() => rows(from, to), [rows, from, to])
  const notes = draft ?? visible
  const held = useMemo(() => rows(time, time + 1e-7), [rows, time])
  const active = new Set(playing ? held.map((n) => n.id) : [])
  const pressed = new Set(playing ? held.map((n) => n.pitch) : [])
  const lane = { notes, zoom, selected: selectedSet, active, x }
  const notation = {
    ...lane,
    project,
    guitar: track.guitar,
    height: layoutHeight,
    leftTime,
    rightTime,
    bass,
  }
  const keys = { height: bodyHeight, top, keyName: project.key, active: pressed }
  const ticks = useMemo(
    () => rulerTicks(leftTime, rightTime, zoom, project.bpm, project.meter, step),
    [leftTime, rightTime, zoom, project.bpm, project.meter, step],
  )
  const zoomAnchor = useRef<number | undefined>(undefined)
  const lastZoom = useRef(zoom)
  const lastPosition = useRef(time)
  const initialized = useRef('')
  const sync = () => {
    const el = viewportRef.current
    if (el)
      setOrigin((o) =>
        o.left === el.scrollLeft && o.top === el.scrollTop
          ? o
          : { left: el.scrollLeft, top: el.scrollTop },
      )
  }
  useLayoutEffect(() => {
    const el = viewportRef.current!
    const observe = () => {
      setViewport((v) =>
        v.width === el.clientWidth && v.height === el.clientHeight
          ? v
          : { width: el.clientWidth, height: el.clientHeight },
      )
      sync()
    }
    const ro = new ResizeObserver(observe)
    ro.observe(el)
    observe()
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = viewportRef.current!
    const key = track.id + view + (all.length ? 'full' : 'empty')
    if (!width || !height || initialized.current === key) return
    initialized.current = key
    el.scrollTop = roll
      ? pitchY(pitchCenter) + ROW / 2 - bodyHeight / 2
      : (layoutHeight - bodyHeight) / 2
    if (!playing && time === 0) el.scrollLeft = 0
    sync()
  }, [
    track.id,
    view,
    all.length,
    width,
    height,
    pitchCenter,
    roll,
    bodyHeight,
    layoutHeight,
    playing,
    time,
  ])
  useLayoutEffect(() => {
    const el = viewportRef.current!
    if (lastZoom.current !== zoom) {
      const offset =
        zoomAnchor.current ?? clamp(time * lastZoom.current - left, 0, width - leftMargin)
      const anchor = (left + offset) / lastZoom.current
      el.scrollLeft = (anchor * zoom - offset) / ratio
      lastZoom.current = zoom
      zoomAnchor.current = undefined
      sync()
    }
    if (lastPosition.current !== time && !drag.current && width) {
      const cursor = x(time)
      if (cursor < leftMargin || cursor > width - 12) {
        el.scrollLeft = (time * zoom - Math.max(0, width - leftMargin) * 0.17) / ratio
        sync()
      }
    }
    lastPosition.current = time
  })
  useEffect(() => {
    const el = viewportRef.current!
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        event.stopPropagation()
        const next = clamp(Math.round(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2)), 10, 800)
        if (next !== zoom) {
          zoomAnchor.current = clamp(
            event.clientX - el.getBoundingClientRect().left - leftMargin,
            0,
            Math.max(0, width - leftMargin),
          )
          setZoom(next)
        }
      } else if (!roll && layoutHeight === bodyHeight && event.deltaY && !event.shiftKey) {
        event.preventDefault()
        el.scrollLeft += event.deltaY / ratio
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoom, setZoom, roll, bodyHeight, layoutHeight, leftMargin, width, ratio])

  function position(e: MouseEvent): Position {
    const rect = viewportRef.current!.getBoundingClientRect()
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top
    const row = y - RULER + top
    const string = tabString(row, track.guitar, layoutHeight)
    const pitch = roll
      ? yPitch(row)
      : score
        ? staffPitch(row, layoutHeight / 2, bass, project.key)
        : stringPitch(track.guitar, string, 0)
    return { x, y, pitch, string, seconds: Math.max(0, (x - leftMargin + left) / zoom) }
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return
    const start = position(e)
    const key = attribute(e, 'data-key')
    if (key) {
      preview(Number(key))
      return
    }
    if (attribute(e, 'data-clef')) {
      setClef(!bass)
      return
    }
    if (start.x < leftMargin && start.y < RULER && roll) {
      setVelocity(!velocity)
      return
    }
    if (start.x < leftMargin - (roll ? 0 : 12)) return
    const id = attribute(e, 'data-velocity') || attribute(e, 'data-note')
    const source = id ? byId.get(id) : undefined
    const additive = e.ctrlKey || e.shiftKey || e.metaKey
    const ids = new Set(additive ? selected : [])
    const base = { start, ids, moved: false }
    if (start.y < RULER) {
      drag.current = { ...base, kind: 'seek' }
      seek(clamp(start.seconds, 0, duration))
    } else if (source) {
      if (additive && selectedSet.has(source.id)) {
        ids.delete(source.id)
        select([...ids])
        return
      }
      const next = additive || selectedSet.has(source.id) ? new Set(selected) : new Set<string>()
      next.add(source.id)
      select([...next])
      const kind = attribute(e, 'data-velocity')
        ? 'velocity'
        : attribute(e, 'data-resize')
          ? 'resize'
          : 'move'
      drag.current = { ...base, kind, ids: next, source }
      if (kind !== 'velocity') preview(source.pitch)
    } else if (start.y < height - velocityHeight) {
      if (!additive) select([])
      drag.current = { ...base, kind: 'box' }
    } else return
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function projected(action: Action, pos: Position, items: Note[]) {
    if (!('source' in action)) return items
    const { source, kind, start, ids } = action
    const delta = pos.seconds - start.seconds
    const dp = tabs ? 0 : pos.pitch - start.pitch
    const dv = Math.round(((start.y - pos.y) * 127) / Math.max(1, velocityHeight - 14))
    const result = editSelection(items, ids, source, kind, delta, dp, dv, step)
    if (tabs && ids.size === 1 && pos.string !== source.string && kind === 'move') {
      const fret = positions(source, track.guitar).find((p) => p.string === pos.string)?.fret
      const moved = result.find((n) => n.id === source.id)
      if (
        moved &&
        fret !== undefined &&
        !result.some(
          (n) =>
            n.id !== moved.id &&
            n.string === pos.string &&
            n.end > moved.start &&
            n.start < moved.end,
        )
      ) {
        return result.map((n) =>
          n.id === source.id ? { ...n, string: pos.string, fret, pinned: true } : n,
        )
      }
    }
    return result
  }

  function move(e: PointerEvent<SVGSVGElement>) {
    const action = drag.current
    if (!action) return
    const pos = position(e),
      origin = action.start
    const dx = pos.x - origin.x,
      dy = pos.y - origin.y
    if (!action.moved && Math.hypot(dx, dy) < 3) return
    action.moved = true
    if (action.kind === 'seek') {
      seek(clamp(pos.seconds, 0, duration))
      return
    }
    if (action.kind === 'box') {
      setBox({
        x: Math.min(origin.x, pos.x),
        y: Math.min(origin.y, pos.y),
        w: Math.abs(dx),
        h: Math.abs(dy),
      })
      return
    }
    const next = projected(action, pos, visible)
    setDraft(next)
    const n = next.find((item) => item.id === action.source.id)
    if (n)
      setHint(
        action.kind === 'velocity'
          ? 'V ' + n.velocity
          : n.name +
              n.octave +
              ' · ' +
              (action.kind === 'resize' ? n.duration : n.start).toFixed(3) +
              ' с',
      )
  }
  function cancel() {
    drag.current = undefined
    setDraft(undefined)
    setBox(undefined)
    setHint('')
  }
  function finish(e: PointerEvent<SVGSVGElement>) {
    const action = drag.current
    if (!action) return
    const pos = position(e),
      start = action.start
    if (action.kind === 'box' && action.moved) {
      const range = rows(Math.min(start.seconds, pos.seconds), Math.max(start.seconds, pos.seconds))
      for (const n of range) {
        const v = tabs ? n.string : n.pitch
        const a = tabs ? start.string : start.pitch,
          b = tabs ? pos.string : pos.pitch
        if (v !== undefined && v >= Math.min(a, b) && v <= Math.max(a, b)) action.ids.add(n.id)
      }
      select([...action.ids])
    } else if (action.kind === 'box') seek(clamp(pos.seconds, 0, duration))
    else if (action.moved && 'source' in action) edit(projected(action, pos, all), [...action.ids])
    cancel()
  }
  function insert(e: MouseEvent) {
    const pos = position(e)
    if (
      attribute(e, 'data-note') ||
      pos.x < leftMargin ||
      pos.y < RULER ||
      pos.y >= height - velocityHeight ||
      pos.pitch > 127
    )
      return
    const start = Math.max(0, snap(pos.seconds, step))
    const added = note(
      {
        start,
        end: start + (step || 60 / project.bpm),
        pitch: pos.pitch,
        velocity: 90,
        confidence: null,
        ...(tabs ? { string: pos.string, fret: 0, pinned: true } : {}),
      },
      track.id,
    )
    if (tabs && rows(added.start, added.end).some((n) => n.string === added.string)) return
    edit([...all, added], [added.id])
    preview(added.pitch)
  }
  function erase(e: MouseEvent) {
    e.preventDefault()
    const id = attribute(e, 'data-note')
    if (id)
      edit(
        all.filter((n) => n.id !== id),
        selected.filter((v) => v !== id),
      )
  }
  const playhead = x(time)
  const contentHeight = RULER + layoutHeight + velocityHeight
  return (
    <div className={`nt-editor ${props.vertical ? 'nt-vertical' : ''}`}>
      <div
        ref={viewportRef}
        className="nt-scroll"
        onScroll={sync}
        tabIndex={0}
        role="region"
        aria-label={roll ? 'Piano Roll' : tabs ? 'Табулатура' : 'Нотный стан'}
      >
        <div className="nt-extent" style={{ width: scrollWidth, height: contentHeight }}>
          <svg
            className="nt-work"
            width={width}
            height={height}
            onPointerDown={begin}
            onPointerMove={move}
            onPointerUp={finish}
            onPointerCancel={cancel}
            onDoubleClick={insert}
            onContextMenu={erase}
          >
            <rect width="100%" height="100%" fill="var(--panel)" />
            <svg y={RULER} width={width} height={bodyHeight} overflow="hidden">
              {roll && <Piano {...keys} />}
              {ticks.map((t) => (
                <path
                  key={t.seconds}
                  d={`M${x(t.seconds)} 0V${bodyHeight}`}
                  stroke={t.major ? 'var(--muted)' : 'var(--line)'}
                  opacity={t.major ? 0.45 : t.beat ? 0.78 : roll ? 0.34 : 0}
                  strokeDasharray={roll || t.major ? undefined : '2 5'}
                />
              ))}
              {roll && props.ghost && (
                <Blocks {...lane} notes={ghosts(from, to)} height={bodyHeight} top={top} ghost />
              )}
              {roll && <Blocks {...lane} height={bodyHeight} top={top} />}
              {!roll && (
                <g transform={`translate(0 ${-top})`}>
                  {score ? <Score {...notation} /> : <Tab {...notation} />}
                </g>
              )}
              {roll ? (
                <Keys {...keys} />
              ) : (
                <g transform={`translate(0 ${-top})`}>
                  {tabs ? <TabNames {...notation} /> : <Clef {...notation} />}
                </g>
              )}
            </svg>
            {velocityHeight > 0 && (
              <svg
                y={height - velocityHeight}
                width={width}
                height={velocityHeight}
                overflow="hidden"
              >
                <Velocities {...lane} height={velocityHeight} />
                <rect width={KEYS} height={velocityHeight} fill="var(--raised)" />
                <text
                  x={KEYS / 2}
                  y={velocityHeight / 2 + 4}
                  textAnchor="middle"
                  fill="var(--muted)"
                  fontSize={10}
                >
                  VELOCITY
                </text>
                <path d="M0 .5h9000" stroke="var(--line)" />
              </svg>
            )}
            <g className="nt-ruler">
              <rect width="100%" height={RULER} fill="var(--raised)" />
              {ticks.map((t) => (
                <g key={t.seconds} transform={`translate(${x(t.seconds)} 0)`}>
                  <path
                    d={`M0 ${t.major ? 8 : t.beat ? 22 : 27}V${RULER}`}
                    stroke="var(--muted)"
                    opacity={t.major ? 0.7 : 0.45}
                  />
                  {t.show && (
                    <text x={6} y={20} fontSize={11} fill="var(--text)">
                      {String(t.bar).padStart(2, '0')}
                    </text>
                  )}
                </g>
              ))}
              <rect width={leftMargin} height={RULER} fill="var(--raised)" />
              <text x="12" y="20" fontSize="11" fill="var(--muted)">
                {project.meter} / 4
              </text>
              {roll && (
                <rect width={KEYS} height={RULER} fill="transparent">
                  <title>Показать или скрыть силу удара</title>
                </rect>
              )}
            </g>
            {playhead >= leftMargin && (
              <g pointerEvents="none" transform={`translate(${playhead} 0)`}>
                <path d={`M0 0V${height}`} stroke="var(--accent)" strokeWidth={1.5} />
                <path d="M-5 0h10v9l-5 5-5-5Z" fill="var(--accent)" />
              </g>
            )}
            {box && (
              <rect
                pointerEvents="none"
                x={box.x}
                y={box.y}
                width={box.w}
                height={box.h}
                stroke="var(--accent)"
                fill="var(--accent)"
                fillOpacity=".08"
                strokeDasharray="3 2"
              />
            )}
            {hint && (
              <g pointerEvents="none">
                <rect x={width - 166} y={3} width={155} height={24} rx={4} fill="var(--bg)" />
                <text x={width - 22} y={19} textAnchor="end" fill="var(--text)" fontSize={12}>
                  {hint}
                </text>
              </g>
            )}
          </svg>
        </div>
      </div>
      {props.showFretboard && <Fretboard {...props} held={held} />}
    </div>
  )
}
