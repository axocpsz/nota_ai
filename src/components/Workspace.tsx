import { useEffect, useMemo, useState, type PointerEvent } from 'react'
import {
  ArrowDownToLine,
  AudioLines,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Guitar,
  Headphones,
  Import,
  Metronome,
  Minus,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Piano,
  Redo2,
  Repeat2,
  Save,
  Settings2,
  SlidersHorizontal,
  Split,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react'
import { Practice } from './Practice'
import Editor from '../editor/Editor'
import { chordAt } from '../music'
import { useSession } from '../core/session'
import { clamp, gridSeconds, timecode, meterLabel } from '../core/model'
import type { EditorView } from '../core/editor'
import type { Player } from '../core/usePlayer'
import type { Prefs, Action } from '../core/prefs'
import type { Clips } from '../services/audio'
import { preview, type SourceMode } from '../services/transport'
import { Field, Mark, Modal, Num, Range, Tool } from './ui'
import { Wave, type Region } from './Audio'
import { Inspector } from './Inspector'
import '../styles/workspace.css'
type Props = {
  player: Player
  clips: Clips
  prefs: Prefs
  setPrefs: (p: Partial<Prefs>) => void
  region?: Region
  change: (r?: Region) => void
  home: () => void
  settings: () => void
  separate: () => void
  analyze: () => void
  importAudio: () => void
  act: (action: Action) => void
  grid: number
  setGrid: (value: number) => void
  strength: number
  setStrength: (n: number) => void
  zoom: number
  setZoom: (n: number) => void
  status: string
}
function Mixer({ clips, importAudio }: { clips: Clips; importAudio: () => void }) {
  const { index, project, update, remove, add, switchTo } = useSession()
  const [confirm, ask] = useState<number>()
  return (
    <aside className="mixer">
      <header>
        <h3>Дорожки</h3>
        <div className="grow" />
        <Tool label="Импортировать дорожку" onClick={importAudio}>
          <Import />
        </Tool>
        <Tool
          label="Добавить пустую дорожку"
          disabled={project.tracks.length >= 128}
          onClick={() => add()}
        >
          <Plus />
        </Tool>
      </header>
      {project.tracks.map((t, i) => {
        const change = (p: Partial<typeof t>) => update(p, i)
        const clip = clips.get(t.audioId ?? '')
        return (
          <article
            className={index === i ? 'current' : ''}
            key={t.id}
            onClick={() => {
              if (index !== i) switchTo(i)
            }}
          >
            <div className="row">
              <button className="number" title="Выбрать дорожку" onClick={() => switchTo(i)}>
                {String(i + 1).padStart(2, '0')}
              </button>
              <input
                key={t.name}
                aria-label="Название дорожки"
                maxLength={100}
                defaultValue={t.name}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
                onBlur={(e) => {
                  const name = e.target.value.trim() || t.name
                  if (name !== t.name) change({ name })
                  else e.target.value = name
                }}
              />
              {project.tracks.length > 1 && (
                <Tool label="Удалить дорожку" onClick={() => ask(i)}>
                  <Trash2 />
                </Tool>
              )}
            </div>
            {clip && <Wave mini clip={clip} time={0} />}
            <div className="row">
              <button title="Соло" aria-pressed={t.solo} onClick={() => change({ solo: !t.solo })}>
                S
              </button>
              <button
                title="Заглушить"
                aria-pressed={t.mute}
                onClick={() => change({ mute: !t.mute })}
              >
                M
              </button>
              <Range
                label="Громкость дорожки"
                max={1}
                step={0.01}
                value={t.volume}
                onChange={(volume) => change({ volume })}
              />
            </div>
            <div className="row">
              <small>{t.notes.length} нот</small>
              <div className="grow" />
              <small>L</small>
              <Range
                label="Панорама"
                min={-1}
                max={1}
                step={0.01}
                value={t.pan}
                onChange={(pan) => change({ pan })}
              />
              <small>R</small>
            </div>
          </article>
        )
      })}
      {confirm !== undefined && (
        <Modal title="Удалить дорожку?" close={() => ask(undefined)}>
          <p>{project.tracks[confirm]?.name}</p>
          <button
            className="quiet danger"
            onClick={() => {
              remove(confirm)
              ask(undefined)
            }}
          >
            Удалить
          </button>
        </Modal>
      )}
    </aside>
  )
}
function PlaybackDialog({ player, close }: { player: Player; close: () => void }) {
  const { settings: s, set } = player
  return (
    <Modal title="Воспроизведение" close={close}>
      <Field name={'Громкость · ' + Math.round(s.volume * 100) + ' %'}>
        <Range
          label="Общая громкость"
          max={1}
          step={0.01}
          value={s.volume}
          onChange={(volume) => set({ volume })}
        />
      </Field>
      <Field name={'Скорость · ' + Math.round(s.rate * 100) + ' %'}>
        <Range
          label="Скорость"
          min={0.25}
          max={2}
          step={0.05}
          value={s.rate}
          onChange={(rate) => set({ rate })}
        />
      </Field>
      <Field name="Транспонировать синтез, полутонов">
        <Num
          label="Транспозиция"
          min={-24}
          max={24}
          value={s.transpose}
          onChange={(transpose) => set({ transpose })}
        />
      </Field>
      <Field name="Смещение синтеза, мс">
        <Num
          label="Смещение"
          min={-500}
          max={500}
          value={s.delay}
          onChange={(delay) => set({ delay })}
        />
      </Field>
      <Field name="Отсчёт перед стартом">
        <input type="checkbox" checked={s.countIn} onChange={() => set({ countIn: !s.countIn })} />
      </Field>
      <p>Для цикла A/B выделите мышью участок на волне и включите повтор.</p>
    </Modal>
  )
}
export function Workspace({
  player,
  clips,
  prefs,
  setPrefs,
  region,
  change,
  home,
  settings,
  analyze,
  separate,
  importAudio,
  act,
  grid,
  setGrid,
  strength,
  setStrength,
  zoom,
  setZoom,
  status,
}: Props) {
  const { project, index, selected, history, future, select, edit, commit } = useSession()
  const t = project.tracks[index],
    clip = clips.get(t.audioId ?? '')
  const [view, viewAs] = useState<EditorView>('roll')
  const [practice, showPractice] = useState(false)
  const [expanded, expand] = useState(false)
  const [portion, setPortion] = useState(43)
  const focus = practice && expanded
  const stopPractice = () => {
    showPractice(false)
    expand(false)
  }
  function dragPractice(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect()
    event.currentTarget.setPointerCapture(event.pointerId)
    const target = event.currentTarget
    target.onpointermove = (move) => {
      setPortion(clamp(((bounds.bottom - move.clientY) / bounds.height) * 100, 25, 72))
    }
    event.currentTarget.onlostpointercapture = () => {
      target.onpointermove = null
      target.onlostpointercapture = null
    }
  }
  const [fret, showFret] = useState(false)
  useEffect(() => {
    if (t.percussion) {
      stopPractice()
      viewAs('roll')
      showFret(false)
    }
  }, [t.percussion])
  const [playSettings, showPlay] = useState(false)
  const [wave, showWave] = useState(true)
  const [w, setWidth] = useState(window.innerWidth)
  const [overlay, openOverlay] = useState('')
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const small = w < 1110
  const left = !focus && (small ? overlay === 'left' : prefs.showLeft),
    right = !focus && (small ? overlay === 'right' : prefs.showRight)
  function resize(e: PointerEvent, side: 'left' | 'right') {
    const start = e.clientX,
      size = prefs[side]
    const move = (ev: globalThis.PointerEvent) =>
      setPrefs({
        [side]: clamp(size + (ev.clientX - start) * (side === 'left' ? 1 : -1), 196, 320),
      })
    window.addEventListener('pointermove', move)
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }
  const step = gridSeconds(project.bpm, grid)
  const { settings: s, time, playing, set, seek } = player
  const chord = useMemo(() => (t.percussion ? '' : chordAt(t.notes, time)), [t.notes, time])
  return (
    <main className="workspace">
      <header className="transport">
        <Tool label="К проектам" onClick={home}>
          <Mark />
        </Tool>
        <input
          className="project-title"
          key={project.title}
          aria-label="Название проекта"
          maxLength={100}
          defaultValue={project.title}
          onBlur={(e) => {
            const title = e.target.value.trim() || project.title
            if (title !== project.title) commit({ ...project, title })
            else e.target.value = title
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <Tool label="Открыть файл" className="wide-only" onClick={() => act('open')}>
          <FolderOpen />
        </Tool>
        <Tool label="Сохранить проект" onClick={() => act('save')}>
          <Save />
        </Tool>
        <span className="nav-rule" />
        <Tool label="Отменить" disabled={!history.length} onClick={() => act('undo')}>
          <Undo2 />
        </Tool>
        <Tool label="Повторить" disabled={!future.length} onClick={() => act('redo')}>
          <Redo2 />
        </Tool>
        <div className="grow" />
        <Tool label="Остановить" onClick={player.stop}>
          <Square fill="currentColor" size={14} />
        </Tool>
        <Tool label={playing ? 'Пауза' : 'Воспроизвести'} className="play" onClick={player.toggle}>
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </Tool>
        <Tool label="Цикл" aria-pressed={s.loop} onClick={() => act('loop')}>
          <Repeat2 />
        </Tool>
        <output className="clock">{timecode(time)}</output>
        <label className="bpm">
          <Num
            label="Темп"
            step={0.1}
            min={20}
            max={400}
            value={project.bpm}
            onChange={(bpm) => commit({ ...project, bpm })}
          />
          <small>BPM</small>
        </label>
        <Tool label="Метроном" aria-pressed={s.click} onClick={() => act('metronome')}>
          <Metronome />
        </Tool>
        <Tool label="Параметры воспроизведения" onClick={() => showPlay(true)}>
          <SlidersHorizontal />
        </Tool>
        <div className="grow" />
        <button className="primary export" aria-label="Экспорт" onClick={() => act('export')}>
          <ArrowDownToLine />
          <span>Экспорт</span>
        </button>
        <Tool label="Настройки" onClick={settings}>
          <Settings2 />
        </Tool>
      </header>
      <div className="workspace-bar">
        <Tool
          label="Список дорожек"
          disabled={focus}
          aria-pressed={left}
          onClick={() => (small ? openOverlay(left ? '' : 'left') : setPrefs({ showLeft: !left }))}
        >
          <PanelLeft />
        </Tool>
        <div className="segments">
          {(['roll', 'score', 'tabs'] as const).map((v) => (
            <button
              key={v}
              disabled={t.percussion && v !== 'roll'}
              aria-pressed={v === view}
              onClick={() => {
                if (v !== 'score') stopPractice()
                viewAs(v)
              }}
            >
              {{ roll: 'Piano Roll', score: 'Ноты', tabs: 'Табы' }[v]}
            </button>
          ))}
        </div>
        <Tool
          label="Падающие ноты"
          aria-pressed={practice}
          disabled={t.percussion}
          onClick={() => {
            if (practice) stopPractice()
            else {
              showFret(false)
              viewAs('score')
              showPractice(true)
              openOverlay('')
            }
          }}
        >
          <Piano />
        </Tool>
        <Tool
          label="Гитарный гриф"
          disabled={t.percussion}
          aria-pressed={fret}
          onClick={() => {
            stopPractice()
            showFret(!fret)
          }}
        >
          <Guitar />
        </Tool>
        <div className="grow" />
        <select
          aria-label="Источник воспроизведения"
          value={s.mode}
          onChange={(e) => set({ mode: e.target.value as SourceMode })}
        >
          {!!player.audio && <option value="original">Оригинал</option>}
          <option value="notes">Синтез</option>
          {!!player.audio && <option value="both">Вместе</option>}
        </select>
        <select aria-label="Сетка" value={grid} onChange={(e) => setGrid(+e.target.value)}>
          <option value="0">Свободно</option>
          {[1, 2, 4, 8, 16, 32, 64].flatMap((n) => [
            <option key={n} value={n}>
              1/{n}
            </option>,
            <option key={n + 't'} value={n * 1.5}>
              1/{n} T
            </option>,
          ])}
        </select>
        <Tool label="Уменьшить" onClick={() => setZoom(Math.max(10, zoom / 1.3))}>
          <Minus />
        </Tool>
        <Tool label="Увеличить" onClick={() => setZoom(Math.min(800, zoom * 1.3))}>
          <Plus />
        </Tool>
        {clip && (
          <button
            className="analyze"
            title="Разделить инструменты"
            aria-label="Разделить"
            onClick={separate}
          >
            <Split />
            <span>Разделить</span>
          </button>
        )}
        <button
          className="analyze"
          onClick={clip ? analyze : importAudio}
          aria-label={clip ? 'Анализ' : 'Импорт'}
        >
          <AudioLines />
          <span>{clip ? 'Анализ' : 'Импорт'}</span>
        </button>
        <Tool
          label="Инспектор"
          disabled={focus}
          aria-pressed={right}
          onClick={() =>
            small ? openOverlay(right ? '' : 'right') : setPrefs({ showRight: !right })
          }
        >
          <PanelRight />
        </Tool>
      </div>
      <div className="studio">
        {small && overlay && (
          <button className="scrim" aria-label="Закрыть панель" onClick={() => openOverlay('')} />
        )}
        {left && (
          <div className="side left" style={{ width: prefs.left }}>
            <Mixer clips={clips} importAudio={importAudio} />
            <div className="resize" onPointerDown={(e) => resize(e, 'left')} />
          </div>
        )}
        <div className="center">
          <div className="editor-host" style={focus ? { display: 'none' } : undefined}>
            <Editor
              {...{
                project,
                changeClef: (staffMode) => useSession.getState().update({ staffMode }),
                track: t,
                view,
                selected,
                time,
                duration: Math.max(player.duration + 240 / project.bpm, 960 / project.bpm),
                playing,
                step,
                zoom,
                leftHand: prefs.leftHand,
                vertical: prefs.vertical,
                ghost: prefs.ghost,
                showFretboard: fret,
                setZoom,
                select,
                seek,
                edit,
                preview: (pitch) => void preview(pitch, t.program, t.percussion),
              }}
            />
          </div>
          {practice && !t.percussion && (
            <>
              {!focus && (
                <div
                  className="practice-size"
                  role="separator"
                  aria-label="Высота клавиатуры"
                  aria-orientation="horizontal"
                  tabIndex={0}
                  aria-valuenow={Math.round(portion)}
                  aria-valuemin={25}
                  aria-valuemax={72}
                  onPointerDown={dragPractice}
                  onKeyDown={(event) => {
                    if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
                      event.preventDefault()
                      event.stopPropagation()
                      setPortion(clamp(portion + (event.key === 'ArrowUp' ? 5 : -5), 25, 72))
                    }
                  }}
                />
              )}
              <div
                className="practice-host"
                style={{
                  height: focus
                    ? '100%'
                    : 'clamp(132px, ' + portion + '%, max(132px, 100% - 155px))',
                }}
              >
                <Practice
                  track={t}
                  project={project}
                  time={time}
                  seek={seek}
                  preview={preview}
                  expanded={expanded}
                  toggle={() => expand(!expanded)}
                />
              </div>
            </>
          )}
          {clip && !practice && (
            <div className="lower">
              <button className="wave-toggle" onClick={() => showWave(!wave)}>
                {wave ? <ChevronDown /> : <ChevronUp />}
                <span>{clip.file.name}</span>
                <small>{clip.buffer.sampleRate} Гц</small>
              </button>
              {wave && <Wave key={t.audioId} {...{ clip, time, seek, region, change }} />}
            </div>
          )}
        </div>
        {right && (
          <div className="side right" style={{ width: prefs.right }}>
            <div className="resize" onPointerDown={(e) => resize(e, 'right')} />
            <Inspector
              {...{ time, step, strength, setStrength }}
              quantizeKey={prefs.keys.quantize}
            />
          </div>
        )}
      </div>
      <footer>
        <Headphones />
        <span>{t.name}</span>
        <span className="nav-rule" />
        {t.notes.length} нот{chord && <b>{chord}</b>}
        <div className="grow" />
        <span>{status}</span>
        <span className="nav-rule" />
        <span>{Math.round(s.rate * 100)}%</span>
        <span>
          {project.key || '—'} · {meterLabel(project)}
        </span>
      </footer>
      {playSettings && <PlaybackDialog player={player} close={() => showPlay(false)} />}
    </main>
  )
}
