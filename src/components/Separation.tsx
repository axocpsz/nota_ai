import { useEffect, useRef, useState } from 'react'
import { type Prefs } from '../core/prefs'
import { bytes, chooseStorage, desktop, info } from '../services/files'
import type { Clip } from '../services/audio'
import {
  engine,
  available,
  instruments,
  type ModelInfo,
  type EngineAction,
  type EngineProgress,
  type StemGroup,
} from '../services/engine'
import { Field, Modal } from './ui'
const labels: Record<string, string> = {
  load: 'Загрузка модели',
  download: 'Загрузка весов',
  verify: 'Проверка SHA-256',
  input: 'Подготовка WAV',
  separate: 'Разделение',
  write: 'Запись WAV',
  import: 'Импорт дорожек',
  list: 'Проверка моделей',
  delete: 'Удаление',
}
export function Separation({
  clip,
  prefs,
  set,
  close,
  complete,
}: {
  clip?: Clip
  prefs: Prefs
  set: (p: Partial<Prefs>) => void
  close: () => void
  complete: (result: StemGroup, transcribe: boolean) => void
}) {
  const [ready, found] = useState<boolean>()
  const [folder, choose] = useState<string | null>()
  const [models, list] = useState<ModelInfo[]>([])
  const [action, busy] = useState<EngineAction>()
  const [status, report] = useState<EngineProgress>()
  const [error, fail] = useState('')
  const [transcribe, setTranscribe] = useState(true)
  const [confirm, agree] = useState(false)
  const [question, ask] = useState(false)
  const [message, tell] = useState('')
  const control = useRef<AbortController | null>(null)
  const model = models.find((m) => m.id === prefs.separation)
  const handle = (e: unknown) => fail(e instanceof Error ? e.message : String(e))
  async function run(task: EngineAction) {
    if (control.current) return
    const token = new AbortController()
    control.current = token
    busy(task)
    ask(false)
    fail('')
    if (task !== 'list') tell('')
    report(undefined)
    try {
      const result = await engine(task, prefs, report, token.signal, clip)
      if (task === 'separate') {
        complete(result, transcribe)
        return
      }
      list(result.models)
      if (task === 'verify') tell('Контрольная сумма совпадает')
    } catch (e) {
      if (!token.signal.aborted) handle(e)
      else
        tell(
          task === 'download'
            ? 'Загрузка приостановлена. Продолжите, когда будете готовы.'
            : 'Операция отменена',
        )
    } finally {
      control.current = null
      busy(undefined)
      report(undefined)
      if (token.signal.aborted && task === 'download') void run('list')
    }
  }
  useEffect(() => {
    let alive = true
    if (desktop)
      Promise.all([available(), info()])
        .then(([installed, dirs]) => {
          if (!alive) return
          found(installed)
          choose(dirs.models.path)
          if (installed && dirs.models.path) void run('list')
        })
        .catch(handle)
    else found(false)
    return () => {
      alive = false
      control.current?.abort()
    }
  }, [])
  async function folderPicker() {
    try {
      const dir = (await chooseStorage('models')).models.path
      choose(dir)
      if (dir) await run('list')
    } catch (e) {
      handle(e)
    }
  }
  return (
    <Modal title="Разделение инструментов" close={action ? undefined : close}>
      <div className="row">
        <i className="status-dot" />
        <h3>HT Demucs</h3>
        <div className="grow" />
        <small>Исследования</small>
      </div>
      <p>
        Demucs разделяет всю аудиодорожку на партии на вашем компьютере. Акустическая и
        электрическая гитары попадают в одну партию. Веса Meta предназначены только для научных
        целей.
      </p>
      {ready === false && (
        <p>
          {desktop
            ? 'Установите дополнительный пакет Nota Engine. Распакуйте папку nota-engine рядом с nota.exe и снова откройте это окно.'
            : 'Модуль доступен в приложении Windows с установленным пакетом Nota Engine.'}
        </p>
      )}
      {ready && (
        <>
          <div className="row">
            <small style={{ wordBreak: 'break-all' }}>{folder ?? 'Выберите папку моделей'}</small>
            <div className="grow" />
            <button className="quiet" disabled={!!action} onClick={folderPicker}>
              Выбрать
            </button>
          </div>
          {folder && !!models.length && (
            <>
              <Field
                name="Модель по умолчанию"
                help="Модель с четырьмя выходами выделяет вокал, ударные, бас и остальные звуки. Для отдельных дорожек гитары и фортепиано выберите шесть выходов. В дорожках могут остаться звуки других инструментов."
              >
                <select
                  value={prefs.separation}
                  disabled={!!action}
                  onChange={(e) => {
                    ask(false)
                    fail('')
                    tell('')
                    set({ separation: e.target.value })
                  }}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              {model && (
                <>
                  <div className="stack">
                    <p>{model.sources.map((n) => instruments[n]).join(' · ')}</p>
                    <small>
                      {model.installed ? 'Установлена' : bytes(model.downloaded) + ' из'} ·{' '}
                      {bytes(model.size)}
                    </small>
                    <details>
                      <summary>Источник и лицензия</summary>
                      <p style={{ userSelect: 'text', overflowWrap: 'anywhere' }}>
                        {model.license} · {model.id}
                        <br />
                        {model.url}
                        <br />
                        SHA-256 · {model.sha256}
                      </p>
                    </details>
                  </div>
                  {model.installed && (
                    <>
                      <Field
                        name="Устройство"
                        help="«Авто» проверяет совместимость видеокарты и доступную память. Если проверка CUDA не пройдёт, разделение запустится на процессоре. В пакете Nota Engine CPU выбирайте «Авто» или «CPU»."
                      >
                        <select
                          disabled={!!action}
                          value={prefs.device}
                          onChange={(e) => set({ device: e.target.value })}
                        >
                          <option value="auto">Авто</option>
                          <option value="cpu">CPU</option>
                          <option value="cuda">NVIDIA CUDA</option>
                        </select>
                      </Field>
                      <Field
                        name="Лимит RAM модуля"
                        help="Оперативная память для разделения. Модуль проверяет расход между фрагментами и останавливается при превышении. При 2048 МБ автоматически включается экономичный режим. Память редактора учитывается отдельно."
                      >
                        <select
                          disabled={!!action}
                          value={prefs.ramMb}
                          onChange={(e) => set({ ramMb: +e.target.value })}
                        >
                          {[2048, 4096, 8192, 16384].map((v) => (
                            <option key={v} value={v}>
                              {v} МБ
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field
                        name="Лимит VRAM"
                        help="Сколько видеопамяти может использовать PyTorch при работе через CUDA. Модуль оставляет запас для других программ. Если видеопамяти мало, переключитесь на CPU."
                      >
                        <select
                          disabled={!!action || prefs.device === 'cpu'}
                          value={prefs.vramMb}
                          onChange={(e) => set({ vramMb: +e.target.value })}
                        >
                          {[2048, 3072, 4096, 5120, 8192].map((v) => (
                            <option key={v} value={v}>
                              {v} МБ
                            </option>
                          ))}
                        </select>
                      </Field>
                      <p>Для CPU видеопамять не нужна. Для GPU требуется сборка модуля с CUDA.</p>
                    </>
                  )}
                  {!action && !question && (
                    <>
                      {(!model.installed || clip) && (
                        <Field name="Использую веса в научных целях">
                          <input
                            type="checkbox"
                            checked={confirm}
                            onChange={() => agree(!confirm)}
                          />
                        </Field>
                      )}
                      {!model.installed ? (
                        <button
                          className="primary"
                          disabled={!confirm}
                          onClick={() => run('download')}
                        >
                          {model.downloaded ? 'Продолжить загрузку' : 'Загрузить модель'}
                        </button>
                      ) : clip ? (
                        <>
                          <Field
                            name="После разделения"
                            help="Распознавание выполняется по очереди на CPU для всех полученных дорожек. Для фортепиано при наличии используется Piano CRNN, для других мелодических партий — Basic Pitch, для ударных используется детектор атак. На тихих дорожках возможны пропуски или ложные ноты."
                          >
                            <select
                              value={transcribe ? 'notes' : 'audio'}
                              onChange={(e) => setTranscribe(e.target.value === 'notes')}
                            >
                              <option value="notes">Аудио и ноты</option>
                              <option value="audio">Только аудио</option>
                            </select>
                          </Field>
                          <p>
                            Исходная дорожка останется в проекте с выключенным звуком.{' '}
                            {transcribe
                              ? 'При отмене анализа дорожки сохранятся без нот.'
                              : 'Для распознавания позже нажмите «Анализ».'}
                          </p>
                          <button
                            className="primary"
                            disabled={!confirm}
                            onClick={() => run('separate')}
                          >
                            Разделить запись
                          </button>
                        </>
                      ) : (
                        <p>Для разделения откройте запись и нажмите «Разделить» в редакторе.</p>
                      )}
                      <div className="row">
                        {model.installed && (
                          <button onClick={() => run('verify')}>Проверить</button>
                        )}
                        <div className="grow" />
                        {model.downloaded > 0 && (
                          <button className="danger" onClick={() => ask(true)}>
                            Удалить
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {question && (
                    <div className="row">
                      Удалить модель?
                      <div className="grow" />
                      <button onClick={() => ask(false)}>Нет</button>
                      <button className="danger" onClick={() => run('delete')}>
                        Удалить
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      {action && (
        <div className="stack">
          <small>
            {labels[status?.stage ?? action]} · {status?.device?.toUpperCase()}{' '}
            {status ? Math.round(status.fraction * 100) + ' %' : ''}
          </small>
          <progress style={{ width: '100%' }} value={status?.fraction} max={1} />
          {['download', 'separate'].includes(action) && (
            <button className="quiet" onClick={() => control.current?.abort()}>
              {action === 'download' ? 'Приостановить' : 'Отменить'}
            </button>
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
