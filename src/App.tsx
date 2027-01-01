import { GlassNavigation, ProjectMotion } from './components/Motion'
import { useEffect, useRef, useState } from 'react'
import { analyzeTracks, unscored, instrumentMode } from './services/stems'
import type { StemGroup } from './services/engine'
import { Separation } from './components/Separation'
import Home from './components/Home'
import { Workspace } from './components/Workspace'
import { Settings } from './components/Settings'
import { Modal } from './components/ui'
import { Export } from './components/Export'
import { Analysis, ImportAudio, type Region, type Progress } from './components/Audio'
import { usePlayer } from './core/usePlayer'
import { useSession, reassign, shift, outsideRegion } from './core/session'
import {
  newProject,
  newTrack,
  id,
  gridSeconds,
  note,
  modes,
  clamp,
  type Project,
  type Detection,
} from './core/model'
import { chord, loadPrefs, type Action, type Prefs } from './core/prefs'
import { detectMeter } from './music/analysis'
import { detectBpm, detectKey, tunings } from './music'
import { decode, wav, dispose, type Clips, type Clip } from './services/audio'
import {
  recent,
  pack,
  unpack,
  recover,
  autosave,
  forget,
  type Recent,
  type Sources,
} from './services/projects'
import { openFile, fullScreen, saveFile } from './services/files'
import { pianoAvailable } from './services/pianoModel'
import { recognitionDefaults, recognize, usesPiano } from './services/recognition'
import splash from '../assets/branding/splash.svg'

type Pending = { clip: Clip; kind: 'new' | 'add' | 'retry' }
function sources(clips: Clips): Sources {
  return new Map([...clips].map(([key, c]) => [key, c.file]))
}
export default function App() {
  const [prefs, setPrefs] = useState(loadPrefs)
  const [intro, showIntro] = useState(
    !prefs.reduced && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [clips, setClips] = useState<Clips>(new Map())
  // Keep clip URLs while undo/redo can still restore a deleted track.
  const [items, list] = useState<Recent[]>([])
  const [editing, show] = useState(false)
  const [motionIndex, setMotionIndex] = useState(-1)
  const [restoring, setRestoring] = useState<'reading' | 'done'>()
  useEffect(() => {
    if (restoring !== 'done') return
    const hide = window.setTimeout(() => setRestoring(undefined), 670)
    return () => window.clearTimeout(hide)
  }, [restoring])
  const [dialog, open] = useState('')
  const [remove, ask] = useState<Recent>()
  const [error, fail] = useState('')
  const [status, tell] = useState('')
  const [drag, over] = useState(false)
  const [progress, report] = useState<Progress>()
  const [pending, prepare] = useState<Pending>()
  const [options, configure] = useState(recognitionDefaults)
  useEffect(() => {
    let current = true
    const check = () =>
      void pianoAvailable()
        .then((hasPiano) => {
          if (current) configure((s) => (s.hasPiano === hasPiano ? s : { ...s, hasPiano }))
        })
        .catch(() => {})
    check()
    window.addEventListener('focus', check)
    window.addEventListener('nota-models', check)
    return () => {
      current = false
      window.removeEventListener('focus', check)
      window.removeEventListener('nota-models', check)
    }
  }, [dialog])
  const [region, change] = useState<Region>()
  const [selection, range] = useState<Region>()
  const [grid, setGrid] = useState(16),
    [strength, setStrength] = useState(100),
    [zoom, setZoom] = useState(100)
  const abort = useRef<AbortController | null>(null)
  const path = useRef<string | undefined>(undefined)
  const session = useSession()
  const { project, index } = session
  const track = project.tracks[index]
  const handle = (e: unknown) => fail(e instanceof Error ? e.message : String(e))
  const player = usePlayer(project, clips, region, prefs.performance, handle)
  const close = () => open('')
  const refresh = () => recent().then(list).catch(handle)
  useEffect(() => {
    void refresh()
    const t = setTimeout(() => showIntro(false), 650)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    Object.assign(document.documentElement.dataset, {
      theme: prefs.theme,
      reduce: String(prefs.reduced),
      mono: String(prefs.mono),
    })
    localStorage.setItem('prefs', JSON.stringify(prefs))
  }, [prefs])
  useEffect(() => {
    change(undefined)
  }, [track.id])
  useEffect(() => {
    if (!editing) return
    let valid = true
    tell('Сохранение…')
    const timer = setTimeout(() => {
      autosave(project, sources(clips))
        .then(() => {
          if (valid) tell('Автосохранение')
        })
        .catch(() => {
          if (valid) tell('Ошибка автосохранения · Ctrl+S')
        })
    }, 300)
    return () => {
      valid = false
      clearTimeout(timer)
    }
  }, [project, clips, editing])
  useEffect(() => {
    if (!clips.size) return
    const used = new Set(
      [project, ...session.history, ...session.future].flatMap((p) =>
        p.tracks.map((t) => t.audioId),
      ),
    )
    const unused = [...clips].filter(([key]) => !used.has(key))
    if (!unused.length) return
    const next = new Map(clips)
    for (const [key, clip] of unused) {
      URL.revokeObjectURL(clip.url)
      next.delete(key)
    }
    setClips(next)
  }, [project, session.history, session.future, clips])
  async function flush() {
    if (editing) await autosave(project, sources(clips))
  }
  function load(p: Project, next: Clips) {
    player.stop()
    player.set({ mode: 'original', loop: false })
    dispose(clips)
    setClips(next)
    session.load(p)
    show(true)
    path.current = undefined
    setZoom(100)
    change(undefined)
  }
  async function home() {
    player.stop()
    try {
      await flush()
      dispose(clips)
      setClips(new Map())
      session.load(newProject())
      show(false)
      await refresh()
    } catch (e) {
      handle(e)
    }
  }
  async function restore(data: Promise<{ project: Project; files: Sources }>, copy = false) {
    const next: Clips = new Map()
    setMotionIndex((i) => (i + 1) % 3)
    setRestoring('reading')
    try {
      const { project: p, files } = await data
      for (const [key, file] of files) next.set(key, await decode(file, prefs.maxMB))
      if (copy) p.id = id()
      await flush()
      load(p, next)
      setRestoring('done')
    } catch (e) {
      setRestoring(undefined)
      dispose(next)
      handle(e)
    }
  }
  async function importFile(file?: File, add = false) {
    try {
      const input = file ?? (await openFile(add, prefs.maxMB))
      if (!input) return
      player.pause()
      if (input.name.toLowerCase().endsWith('.nota')) await restore(unpack(input), true)
      else {
        report({ started: performance.now(), fraction: 0, stage: 'Чтение файла' })
        const clip = await decode(input, prefs.maxMB)
        range(undefined)
        prepare({ clip, kind: add ? 'add' : 'new' })
      }
    } catch (e) {
      handle(e)
    } finally {
      report(undefined)
    }
  }
  const batchCount = project.tracks.filter((t) => unscored(t, clips)).length
  async function batch(group?: StemGroup, transcribe = true) {
    close()
    prepare(undefined)
    const source = group?.tracks ?? project.tracks
    let tracks = source
    let failed = false
    const controller = new AbortController()
    if (transcribe) {
      const started = performance.now()
      abort.current = controller
      try {
        const result = await analyzeTracks(
          source,
          group?.clips ?? clips,
          options,
          prefs.cache,
          controller.signal,
          (fraction, stage, drums, piano) => report({ fraction, stage, drums, piano, started }),
        )
        tracks = result.tracks
        failed = result.failures.length > 0
        if (failed) fail('Не удалось распознать часть дорожек. ' + result.failures.join(' · '))
      } catch (error) {
        failed = true
        if (!controller.signal.aborted) handle(error)
      } finally {
        abort.current = null
        report(undefined)
      }
    }
    if (group) {
      const next = project.tracks.map((t, i) => ({
        ...t,
        mute: i === index || t.mute,
        solo: false,
      }))
      next.splice(index + 1, 0, ...tracks)
      setClips(new Map([...clips, ...group.clips]))
      const melodic = tracks.findIndex((t) => !t.percussion && t.notes.length > 0)
      const first = melodic >= 0 ? melodic : tracks.findIndex((t) => t.notes.length > 0)
      session.commit({ ...project, tracks: next }, index + 1 + Math.max(0, first), [])
      player.set({ mode: 'original' })
    } else if (!controller.signal.aborted && tracks.some((t, i) => t !== source[i])) {
      session.commit({ ...project, tracks }, index, [])
    }
    if (
      transcribe &&
      !failed &&
      !controller.signal.aborted &&
      tracks.every((t, i) => t === source[i] || !t.notes.length)
    )
      open('noBatchNotes')
  }
  function retry() {
    const clip = clips.get(track.audioId ?? '')
    if (clip) {
      player.pause()
      configure((s) => ({
        ...s,
        mode:
          track.percussion || project.tracks.length > 1 || unscored(track, clips)
            ? instrumentMode(track)
            : s.mode === 'drums'
              ? 'auto'
              : s.mode,
      }))
      range(region)
      prepare({ clip, kind: 'retry' })
    }
  }
  function discard() {
    if (pending && pending.kind !== 'retry') URL.revokeObjectURL(pending.clip.url)
    prepare(undefined)
  }
  async function crop() {
    if (!selection || !pending) return
    const { clip } = pending
    try {
      const file = new File(
        [wav(clip.buffer, ...selection)],
        clip.file.name.replace(/\.[^.]*$/, '') + '.wav',
        { type: 'audio/wav' },
      )
      const next = await decode(file, prefs.maxMB)
      URL.revokeObjectURL(clip.url)
      prepare({ ...pending, clip: next })
      range(undefined)
    } catch (e) {
      handle(e)
    }
  }
  async function accept(analyze: boolean) {
    if (!pending) return
    const { clip, kind } = pending
    const [start, end] = selection ?? [0, clip.buffer.duration]
    const controller = new AbortController()
    abort.current = controller
    const started = performance.now()
    try {
      const events: Detection[] = analyze
        ? await recognize(
            clip,
            start,
            end,
            options,
            prefs.cache,
            (fraction, stage) =>
              report({
                fraction,
                stage,
                started,
                piano: usesPiano(options),
                drums: options.mode === 'drums',
              }),
            controller.signal,
          )
        : []
      controller.signal.throwIfAborted()
      const detections = events.map((n) => shift(n, start))
      const t =
        kind === 'retry'
          ? { ...track }
          : newTrack(
              options.mode === 'auto'
                ? clip.file.name.replace(/\.[^.]*$/, '')
                : modes[options.mode],
            )
      if (kind === 'retry' && selection && !!t.percussion !== (options.mode === 'drums'))
        throw new Error('Для смены типа дорожки снимите выделение и повторите анализ')
      t.percussion = options.mode === 'drums'
      if (kind !== 'retry') {
        t.audioId = id()
        t.program =
          ({ piano: 0, electric: 27, acoustic: 25, bass: 33, vocal: 53 } as Record<string, number>)[
            options.mode
          ] ?? (usesPiano(options) ? 0 : 27)
        if (options.mode === 'bass') t.guitar.tuning = tunings['Бас 4 · E Standard']
      }
      const keep = <T extends Detection>(notes: T[]) =>
        selection ? outsideRegion(notes, start, end) : []
      t.raw = [...keep(t.raw), ...detections].sort((a, b) => a.start - b.start)
      t.notes = reassign(t, [...keep(t.notes), ...detections.map((n) => note(n, t.id))])
      const next = new Map(clips)
      next.set(t.audioId!, clip)
      if (kind === 'new') {
        const p = newProject(clip.file.name.replace(/\.[^.]*$/, ''))
        p.tracks = [t]
        p.bpm = detectBpm(t.notes) ?? 120
        p.meter = detectMeter(t.notes, p.bpm) ?? 4
        p.key = t.percussion ? '' : detectKey(t.notes)
        await flush()
        controller.signal.throwIfAborted()
        load(p, new Map([[t.audioId!, clip]]))
      } else if (kind === 'add') {
        session.add(t)
        setClips(next)
      } else {
        const tracks = project.tracks.slice()
        tracks[index] = t
        session.commit({ ...project, tracks }, index, [])
      }
      prepare(undefined)
      if (selection) player.seek(start)
      if (analyze && !detections.length) open('empty')
    } catch (e) {
      if (!controller.signal.aborted) handle(e)
    } finally {
      report(undefined)
      abort.current = null
    }
  }
  async function save(as = false) {
    const projectId = project.id
    try {
      const result = await saveFile(
        pack(project, sources(clips)),
        project.title + '.nota',
        as ? undefined : path.current,
      )
      if (result && useSession.getState().project.id === projectId) {
        path.current = result
        tell('Файл сохранён')
      }
    } catch (e) {
      handle(e)
    }
  }
  function act(action: Action) {
    switch (action) {
      case 'open':
        void importFile()
        break
      case 'fullscreen':
        void fullScreen().catch(handle)
        break
      case 'play':
        player.toggle()
        break
      case 'save':
      case 'saveAs':
        void save(action === 'saveAs')
        break
      case 'export':
        player.pause()
        open('export')
        break
      case 'undo':
        session.undo()
        break
      case 'redo':
        session.redo()
        break
      case 'metronome':
        player.set({ click: !player.settings.click })
        break
      case 'loop':
        player.set({ loop: !player.settings.loop })
        break
      default:
        session.apply(action, player.time, gridSeconds(project.bpm, grid), strength)
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        restoring === 'reading' ||
        e.defaultPrevented ||
        document.querySelector('dialog[open]') ||
        (e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable=true]')
      )
        return
      const action = (Object.keys(prefs.keys) as Action[]).find((k) => prefs.keys[k] === chord(e))
      if (!action || (!editing && !['open', 'fullscreen'].includes(action))) return
      e.preventDefault()
      act(action)
    }
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey && editing) {
        e.preventDefault()
        setZoom((v) => clamp(v * (e.deltaY > 0 ? 0.85 : 1.18), 10, 800))
      }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('wheel', wheel)
    }
  })
  return (
    <div
      style={{ height: '100%' }}
      onDragOver={(e) => {
        e.preventDefault()
        if (!document.querySelector('dialog[open]')) over(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) over(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        over(false)
        const file = e.dataTransfer.files[0]
        if (file && restoring !== 'reading' && !document.querySelector('dialog[open]'))
          void importFile(file, editing)
      }}
    >
      <div style={{ height: '100%' }} inert={restoring === 'reading'}>
        {editing ? (
          <Workspace
            {...{
              player,
              clips,
              prefs,
              setPrefs: (patch: Partial<Prefs>) => setPrefs((p) => ({ ...p, ...patch })),
              region,
              change,
              home,
              settings: () => open('settings'),
              separate: () => {
                player.pause()
                open('separate')
              },
              analyze: retry,
              importAudio: () => importFile(undefined, true),
              act,
              grid,
              setGrid,
              strength,
              setStrength,
              zoom,
              setZoom,
              status,
            }}
          />
        ) : (
          <Home
            piano={options.hasPiano && options.preferPiano}
            items={items}
            create={() => load(newProject(), new Map())}
            open={() => importFile()}
            settings={() => open('settings')}
            models={() => open('models')}
            resume={(key) => restore(recover(key))}
            remove={ask}
          />
        )}
      </div>
      <GlassNavigation />
      {restoring && (
        <div className={'project-loader ' + restoring} role="status" aria-label="Загрузка проекта">
          <ProjectMotion index={motionIndex} />
        </div>
      )}
      {intro && (
        <div className="splash">
          <img src={splash} alt="NOTA" />
        </div>
      )}
      {drag && <div className="drop-overlay">Отпустите файл для импорта</div>}
      {remove && (
        <Modal title="Удалить локальную копию?" close={() => ask(undefined)}>
          <p>Проект «{remove.title}» исчезнет из недавних. Файлы .nota на диске сохранятся.</p>
          <button
            className="danger quiet"
            onClick={() =>
              forget(remove.id)
                .then(refresh)
                .then(() => ask(undefined))
                .catch(handle)
            }
          >
            Удалить
          </button>
        </Modal>
      )}
      {(dialog === 'settings' || dialog === 'models') && (
        <Settings
          piano={options.hasPiano}
          prefs={prefs}
          set={(patch) => setPrefs((p) => ({ ...p, ...patch }))}
          close={close}
          models={dialog === 'models'}
          separate={() => open('manage')}
        />
      )}
      {(dialog === 'separate' || dialog === 'manage') && (
        <Separation
          prefs={prefs}
          set={(patch) => setPrefs((p) => ({ ...p, ...patch }))}
          clip={dialog === 'separate' ? clips.get(track.audioId ?? '') : undefined}
          close={() => (dialog === 'manage' ? open('models') : close())}
          complete={(result, transcribe) => {
            if (project.tracks.length + result.tracks.length > 128) {
              dispose(result.clips)
              throw new Error('Слишком много дорожек')
            }
            void batch(result, transcribe)
          }}
        />
      )}
      {dialog === 'export' && (
        <Export {...{ project, clips, index, region, mode: player.settings.mode, close }} />
      )}
      {dialog === 'noBatchNotes' && !error && (
        <Modal title="Ноты не найдены" close={close}>
          <p>
            На пустых дорожках события не обнаружены. Проверьте звук через S и повторите «Анализ» с
            ручным порогом.
          </p>
        </Modal>
      )}
      {dialog === 'empty' && (
        <Modal title="Ноты не найдены" close={close}>
          <p>
            {options.mode === 'drums'
              ? 'Уменьшите порог атаки или выберите фрагмент с отчётливыми ударами.'
              : 'Проверьте границы частот и минимальную длительность. Если ноты тихие, выберите «Вручную» и уменьшите порог уверенности.'}
          </p>
          <p>Нажмите «Анализ» на дорожке, чтобы изменить настройки и попробовать снова.</p>
        </Modal>
      )}
      {pending && !progress && (
        <ImportAudio
          key={pending.clip.url}
          clip={pending.clip}
          region={selection}
          change={range}
          options={options}
          batch={pending.kind === 'retry' && batchCount > 0 ? () => void batch() : undefined}
          batchCount={batchCount}
          set={configure}
          start={() => accept(true)}
          skip={() => (pending.kind === 'retry' ? discard() : accept(false))}
          close={discard}
          crop={crop}
          retry={pending.kind === 'retry'}
        />
      )}
      {progress && (
        <Analysis
          progress={progress}
          cancel={abort.current ? () => abort.current?.abort() : undefined}
        />
      )}
      {!!error && (
        <Modal title="Ошибка" close={() => fail('')}>
          <p role="alert">{error}</p>
        </Modal>
      )}
    </div>
  )
}
