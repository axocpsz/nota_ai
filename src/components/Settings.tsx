import { invoke } from '@tauri-apps/api/core'
import { pianoSize, selectPianoFile, readPiano } from '../services/pianoModel'
import references from './modelReferences.json'
import { useEffect, useState } from 'react'
import { FolderOpen, ShieldCheck } from 'lucide-react'
import { chord, defaultKeys, shortcuts, type Action, type Prefs } from '../core/prefs'
import {
  bytes,
  chooseStorage,
  clearCache,
  desktop,
  info,
  type StorageInfo,
} from '../services/files'
import { Field, Modal, Tool } from './ui'
import modelUrl from '../../engine/models/nmp.onnx?url'
export function Settings({
  prefs,
  set,
  close,
  piano,
  models = false,
  separate,
}: {
  prefs: Prefs
  set: (change: Partial<Prefs>) => void
  close: () => void
  piano: boolean
  models?: boolean
  separate: () => void
}) {
  const [tab, select] = useState(models ? 'Модели' : 'Вид')
  const [binding, bind] = useState<Action>()
  const [message, tell] = useState('')
  const [storage, refresh] = useState<StorageInfo>()
  const [licenses, show] = useState('')
  const [busy, wait] = useState(false)
  async function run(task: () => Promise<StorageInfo>) {
    wait(true)
    tell('')
    try {
      refresh(await task())
      window.dispatchEvent(new Event('nota-models'))
    } catch (e) {
      tell(String(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (desktop) void run(info)
  }, [])
  useEffect(() => {
    if (!binding) return
    const listen = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') {
        bind(undefined)
        return
      }
      const key = chord(e)
      if (!key) return
      if (Object.entries(prefs.keys).some(([a, k]) => a !== binding && k === key)) {
        tell('Это сочетание уже занято')
        return
      }
      set({ keys: { ...prefs.keys, [binding]: key } })
      bind(undefined)
      tell('')
    }
    window.addEventListener('keydown', listen, true)
    return () => window.removeEventListener('keydown', listen, true)
  }, [binding, prefs.keys])
  async function verify() {
    try {
      const data = await (await fetch(modelUrl)).arrayBuffer()
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
        .map((n) => n.toString(16).padStart(2, '0'))
        .join('')
      tell(
        hash === '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'
          ? 'SHA-256 совпадает. Модель готова.'
          : 'Модель повреждена. Переустановите Nota.',
      )
    } catch {
      tell('Не удалось проверить модель')
    }
  }
  async function notices() {
    const parts = import.meta.glob(
      [
        '../../assets/fonts/*.txt',
        '../../assets/icons/*.txt',
        '../../engine/models/*.txt',
        '../../assets/legal/*.txt',
      ],
      { query: '?raw', import: 'default' },
    )
    const texts = await Promise.all(
      Object.entries(parts).map(async ([file, get]) => file + '\n' + (await get())),
    )
    show(texts.join('\n\n'))
  }
  return (
    <Modal title="Настройки" close={close} className="settings">
      <div className="segments">
        {['Вид', 'Звук', 'Модели', 'Диски', 'Клавиши'].map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              select(t)
              tell('')
              bind(undefined)
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'Вид' && (
        <>
          <Field name="Тема">
            <select value={prefs.theme} onChange={(e) => set({ theme: e.target.value })}>
              <option value="dark">Тёмная</option>
              <option value="light">Светлая</option>
            </select>
          </Field>
          {(
            [
              ['mono', 'Монохромный режим'],
              ['reduced', 'Уменьшить движение'],
              ['ghost', 'Показывать фоновые ноты'],
              ['leftHand', 'Гриф для левши'],
              ['vertical', 'Вертикальный гриф'],
            ] as const
          ).map(([k, name]) => (
            <Field key={k} name={name}>
              <input type="checkbox" checked={prefs[k]} onChange={() => set({ [k]: !prefs[k] })} />
            </Field>
          ))}
          <details
            onToggle={(e) => {
              if (e.currentTarget.open && !licenses) void notices()
            }}
          >
            <summary>Лицензии компонентов</summary>
            <pre>{licenses}</pre>
          </details>
        </>
      )}
      {tab === 'Звук' && (
        <>
          <Field
            name="Режим обработки"
            help="Экономичный режим делит запись для Demucs на короткие фрагменты и использует меньше потоков процессора. В режиме максимального качества фрагменты длиннее и сильнее перекрываются. Настройки распознавания Basic Pitch сохраняются."
          >
            <select
              value={prefs.performance}
              onChange={(e) =>
                set({
                  performance: e.target.value,
                  maxMB: ({ eco: 512, balanced: 1024, quality: 2048 } as Record<string, number>)[
                    e.target.value
                  ],
                })
              }
            >
              <option value="eco">Экономичный</option>
              <option value="balanced">Сбалансированный</option>
              <option value="quality">Максимальное качество</option>
            </select>
          </Field>
          <Field
            name="Лимит PCM на дорожку"
            help="PCM — звук в памяти после распаковки. Даже небольшой MP3 может занять сотни мегабайт. Если запись не открывается из-за лимита, увеличьте его при наличии свободной памяти или возьмите более короткий файл."
          >
            <select value={prefs.maxMB} onChange={(e) => set({ maxMB: Number(e.target.value) })}>
              {[256, 512, 1024, 2048].map((n) => (
                <option key={n} value={n}>
                  {n} МБ
                </option>
              ))}
            </select>
          </Field>
          <p>
            Смена режима задаёт новый лимит PCM и частоту обновления курсора. Обе модели
            распознавания работают локально на процессоре.
          </p>
          {desktop && (
            <Field
              name="Кэш распознавания"
              help="Nota сохраняет найденные ноты на диске. При повторном анализе того же звука с той же моделью и настройками Nota может пропустить вычисления. Очистить кэш можно на вкладке «Диски»."
            >
              <input
                type="checkbox"
                checked={prefs.cache}
                onChange={() => set({ cache: !prefs.cache })}
              />
            </Field>
          )}
        </>
      )}
      {tab === 'Модели' && (
        <>
          <div className="row">
            <h3>Piano CRNN</h3>
            <div className="grow" />
            <small>{piano ? 'Доступна' : 'Нужны веса'}</small>
          </div>
          <p>
            Основная модель для «Авто» и «Фортепиано» после установки. Определяет высоту, начало,
            конец и силу нажатия 88 клавиш. Педаль пока не записывается.
          </p>
          <Field name="Размер">{bytes(pianoSize)} · ONNX · CPU</Field>
          <Field name="Источник">Q. Kong · Ossia · CC BY 4.0</Field>
          {desktop ? (
            <>
              <p>
                Сначала выберите папку на вкладке «Диски». В установщике Piano CRNN укажите ту же
                исходную папку. После установки вернитесь в Nota.
              </p>
              {storage?.models.path && (
                <small style={{ overflowWrap: 'anywhere' }}>
                  Каталог весов · {storage.models.path}
                </small>
              )}
              <button
                className="quiet"
                onClick={() =>
                  void invoke('open_model_reference', {
                    url: references.find((r) => r.url.endsWith('/models-1'))!.url,
                  }).catch(() => tell('Не удалось открыть GitHub'))
                }
              >
                Установщики весов на GitHub ↗
              </button>
              <small>
                В разделе Assets есть общий ZIP с загрузчиками Piano CRNN, Demucs 4 и Demucs 6. Для
                разделения также нужен модуль CPU.
              </small>
            </>
          ) : (
            <Field name="Веса на сеанс">
              <input
                aria-label="Веса на сеанс"
                type="file"
                accept=".onnx"
                disabled={busy}
                onChange={async (event) => {
                  const file = event.target.files?.[0]
                  if (!file) return
                  wait(true)
                  try {
                    await selectPianoFile(file)
                    window.dispatchEvent(new Event('nota-models'))
                    tell('Модель загружена на этот сеанс')
                  } catch (e) {
                    tell(String(e))
                  } finally {
                    wait(false)
                  }
                }}
              />
            </Field>
          )}
          {piano && (
            <button
              className="quiet"
              disabled={busy}
              onClick={async () => {
                wait(true)
                try {
                  await readPiano()
                  tell('Piano CRNN · SHA-256 совпадает')
                } catch (e) {
                  tell(String(e))
                } finally {
                  wait(false)
                }
              }}
            >
              Проверить Piano CRNN
            </button>
          )}
          <div className="row">
            <i className="status-dot" />
            <h3>Basic Pitch</h3>
            <div className="grow" />
            <small>Установлена</small>
          </div>
          <p>
            Нейросеть ищет высоту, начало и конец каждой ноты, в том числе в аккордах. Лучше всего
            работает с одним инструментом. Для ударных выберите «Ударные · DSP» при импорте.
          </p>
          <Field name="Версия">ICASSP 2022 · ONNX</Field>
          <Field name="Размер">{bytes(230444)}</Field>
          <Field name="Устройство">CPU · WASM SIMD</Field>
          <Field name="Видеопамять">Не требуется</Field>
          <Field name="Оперативная память">Зависит от записи</Field>
          <Field name="Источник">Spotify · Apache 2.0</Field>
          <p>
            Модель встроена и работает без интернета. Проверка целостности сверяет файл модели с
            эталоном. Для разделения записи на инструменты нужен дополнительный модуль Demucs.
          </p>
          <button className="quiet" onClick={verify}>
            <ShieldCheck />
            Проверить целостность
          </button>
          <button className="quiet" onClick={separate}>
            Модели разделения · Demucs
          </button>
          <h3>Другие модели и исследования</h3>
          <p>
            Для Aria-AMT, YourMT3+ и TabCNN+ доступны только ссылки. Открытие страницы не отправляет
            запись.
          </p>
          <div className="model-references">
            {references.map(({ name, info, url }) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title={url}
                onClick={(event) => {
                  if (!desktop) return
                  event.preventDefault()
                  void invoke('open_model_reference', { url }).catch(() =>
                    tell('Не удалось открыть страницу. Ссылка для копирования · ' + url),
                  )
                }}
              >
                <span>
                  {name}
                  <span aria-hidden="true"> ↗</span>
                </span>
                <small>{info}</small>
              </a>
            ))}
          </div>
        </>
      )}
      {tab === 'Диски' &&
        (desktop ? (
          <>
            {storage &&
              (['models', 'cache', 'projects'] as const).map((k) => (
                <div className="stack" key={k}>
                  <div className="row">
                    <h3>
                      {
                        {
                          models: 'Дополнительные модели',
                          cache: 'Кэш анализа',
                          projects: 'Проекты',
                        }[k]
                      }
                    </h3>
                    <div className="grow" />
                    <Tool
                      disabled={busy}
                      label="Выбрать папку"
                      onClick={() => run(() => chooseStorage(k))}
                    >
                      <FolderOpen />
                    </Tool>
                  </div>
                  <p style={{ overflowWrap: 'anywhere' }}>
                    {storage[k].path || 'Папка не выбрана'}
                  </p>
                  <small>
                    Занято {bytes(storage[k].usedBytes)} · свободно {bytes(storage[k].freeBytes)}
                  </small>
                </div>
              ))}
            {busy && <p>Проверка хранилища…</p>}
            {storage && (
              <button
                className="quiet"
                disabled={busy || !storage.cache.usedBytes}
                onClick={() => run(clearCache)}
              >
                Очистить кэш анализа
              </button>
            )}
            <p>
              Папка проектов используется при сохранении файлов. Копии для восстановления хранятся
              отдельно в профиле WebView2.
            </p>
          </>
        ) : (
          <p>
            Выбор дисков доступен в приложении Windows. В браузере проекты сохраняются в локальном
            хранилище этого сайта.
          </p>
        ))}
      {tab === 'Клавиши' && (
        <>
          {Object.entries(shortcuts).map(([action, [, description]]) => (
            <Field key={action} name={description}>
              <button className="quiet" onClick={() => bind(action as Action)}>
                {binding === action ? 'Нажмите клавиши…' : prefs.keys[action as Action]}
              </button>
            </Field>
          ))}
          <button
            onClick={() => {
              set({ keys: defaultKeys })
              bind(undefined)
            }}
          >
            Восстановить сочетания
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </Modal>
  )
}
