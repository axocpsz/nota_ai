import { useMemo } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { lowerStaff, staffMode } from '../music/staff'
import { note, meterLabel, label, pitches, type Guitar, type Note } from '../core/model'
import { useSession } from '../core/session'
import { tunings, positions } from '../music'
import { Field, Num, Range, Tool } from './ui'
const techniques = [
  'Bend',
  'Release',
  'Slide',
  'Hammer-on',
  'Pull-off',
  'Vibrato',
  'Palm mute',
  'Harmonics',
  'Tapping',
]
export function Inspector({
  time,
  step,
  strength,
  setStrength,
  quantizeKey,
}: {
  time: number
  step: number
  strength: number
  setStrength: (n: number) => void
  quantizeKey: string
}) {
  const { project, index, selected, apply, edit, update, commit } = useSession()
  const track = project.tracks[index],
    g = track.guitar
  const chosen = useMemo(() => new Set(selected), [selected])
  const n = useMemo(() => track.notes.find((v) => chosen.has(v.id)), [track.notes, chosen])
  const patch = (part: Partial<Note>, all = false) =>
    edit(
      track.notes.map((v) => (v.id === n?.id || (all && chosen.has(v.id)) ? { ...v, ...part } : v)),
    )
  const configure = (part: Partial<Guitar>) =>
    update({ guitar: { ...g, ...part }, notes: track.notes.map((n) => ({ ...n, pinned: false })) })
  const preset = Object.keys(tunings).find((k) => tunings[k].join() === g.tuning.join())
  const options = n
    ? positions(n, g).filter(
        (p) =>
          !track.notes.some(
            (other) =>
              other.id !== n.id &&
              other.pinned &&
              other.string === p.string &&
              other.start < n.end &&
              other.end > n.start,
          ),
      )
    : []
  return (
    <aside className="inspector">
      <section>
        <div className="row">
          <h3>{selected.length > 1 ? 'Выбрано · ' + selected.length : 'Свойства ноты'}</h3>
          <div className="grow" />
          {n && (
            <Tool label="Удалить ноты" onClick={() => apply('remove', time, step, strength)}>
              <Trash2 />
            </Tool>
          )}
        </div>
        {!n ? (
          <p>Выберите ноту или дважды нажмите на сетку для добавления.</p>
        ) : (
          <>
            <div className="row note-name">
              <strong>
                {track.percussion
                  ? (({ 36: 'Бочка', 38: 'Малый', 42: 'Хэт' } as Record<number, string>)[n.pitch] ??
                    'GM ' + n.pitch)
                  : label(n.pitch)}
              </strong>
              {!track.percussion && <small>{n.frequency.toFixed(1)} Гц</small>}
            </div>
            <Field name="MIDI">
              <Num
                label="Высота MIDI"
                max={127}
                value={n.pitch}
                onChange={(pitch) => patch({ pitch, pinned: false })}
              />
            </Field>
            <Field name="Начало, с">
              <Num
                label="Начало"
                value={+n.start.toFixed(3)}
                max={86399}
                step={0.001}
                onChange={(start) => patch({ start, end: start + n.duration })}
              />
            </Field>
            <Field name="Длина, с">
              <Num
                label="Длительность"
                value={+n.duration.toFixed(3)}
                min={0.01}
                max={86400 - n.start}
                step={0.001}
                onChange={(v) => patch({ end: n.start + v })}
              />
            </Field>
            <Field
              name="Velocity"
              help="Сила звучания ноты в MIDI от 1 до 127. Nota оценивает её по записи. Измените значение, чтобы сделать выделенные ноты тише или громче в синтезе."
            >
              <Num
                label="Velocity"
                min={1}
                max={127}
                value={n.velocity}
                onChange={(velocity) => patch({ velocity }, true)}
              />
            </Field>
            <Field
              name="Уверенность"
              help={
                n.confidence === null
                  ? 'Прочерк означает, что у ноты нет оценки. Для ударов, найденных в режиме «Ударные · DSP», и нот, добавленных вручную, уверенность не вычисляется.'
                  : 'Насколько отчётливо модель слышала эту ноту. Оценка сохраняется после правок. Пунктир в Piano Roll отмечает ноты с оценкой ниже 60 %. Проверьте их на слух.'
              }
            >
              <small>{n.confidence === null ? '—' : Math.round(n.confidence * 100) + ' %'}</small>
            </Field>
            {!track.percussion && (
              <>
                {staffMode(track) === 'grand' && (
                  <Field
                    name="Стан ноты"
                    help="Автоматическое распределение зависит от высоты. Выберите верхний или нижний стан, чтобы перенести выделенные ноты без изменения звука."
                  >
                    <select
                      value={n.staff ?? ''}
                      onChange={(e) =>
                        patch(
                          {
                            staff:
                              e.target.value === '1' ? 1 : e.target.value === '2' ? 2 : undefined,
                          },
                          true,
                        )
                      }
                    >
                      <option value="">
                        Авто · {lowerStaff(n, track.splitPitch) ? 'нижний' : 'верхний'}
                      </option>
                      <option value="1">Верхний</option>
                      <option value="2">Нижний</option>
                    </select>
                  </Field>
                )}
                <Field
                  name="Струна / лад"
                  help="Nota подбирает удобные позиции с учётом строя и занятых струн. «Авто» с прочерком означает, что позиция не найдена. Выберите пару вручную, чтобы закрепить её."
                >
                  <select
                    value={n.pinned ? (n.string ?? '') : ''}
                    onChange={(e) => {
                      const pos = options.find((p) => p.string === +e.target.value)
                      patch({ ...pos, pinned: !!pos })
                    }}
                  >
                    <option value="">Авто {n.string ? n.string + ' / ' + n.fret : '—'}</option>
                    {options.map((p) => (
                      <option key={p.string} value={p.string}>
                        {p.string} / {p.fret}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  name={n.tentative ? 'Приём ≈' : 'Приём'}
                  helpLabel="Приём"
                  help="По изменению высоты Nota предполагает подтяжку (Bend), возврат (Release) или вибрато. Знак ≈ отмечает предположение. Прослушайте оригинал и при необходимости исправьте обозначение."
                >
                  <select
                    value={n.technique ?? ''}
                    onChange={(e) =>
                      patch({ technique: e.target.value || undefined, tentative: false }, true)
                    }
                  >
                    <option value="">Нет</option>
                    {[...new Set([...techniques, ...(n.technique ? [n.technique] : [])])].map(
                      (t) => (
                        <option key={t}>{t}</option>
                      ),
                    )}
                  </select>
                </Field>
              </>
            )}
          </>
        )}
      </section>
      <section>
        <h3>Квантование</h3>
        <Field
          name={strength + ' %'}
          helpLabel="Сила квантования"
          help="Квантование сдвигает начало каждой ноты к ближайшей линии сетки. При 50 % ноты пройдут половину пути, при 100 % попадут на сетку. Если ничего не выделено, сдвинутся все ноты дорожки."
        >
          <Range
            aria-valuetext={strength + ' %'}
            label="Сила квантования"
            value={strength}
            onChange={setStrength}
          />
        </Field>
        <button
          className="quiet"
          title={quantizeKey}
          disabled={!track.notes.length || !step}
          onClick={() => apply('quantize', time, step, strength)}
        >
          Применить {selected.length ? 'к выбору' : 'ко всем'}
          {quantizeKey.length === 1 && ' · ' + quantizeKey}
        </button>
        {!!track.raw.length && (
          <button
            onClick={() => {
              update({ notes: track.raw.map((n) => note(n, track.id)) })
              useSession.getState().select([])
            }}
          >
            <RotateCcw />
            Исходные ноты
          </button>
        )}
      </section>
      <section>
        <h3>Композиция</h3>
        <Field
          name="Тональность"
          help="При создании проекта Nota ищет подходящую тональность по распознанным нотам. Прочерк означает, что она не задана. При смене тональности высота нот сохраняется."
        >
          <select value={project.key} onChange={(e) => commit({ ...project, key: e.target.value })}>
            <option value="">—</option>
            {pitches
              .flatMap((p) => [p, p + 'm'])
              .map((k) => (
                <option key={k}>{k}</option>
              ))}
          </select>
        </Field>
        <Field
          name="Размер"
          help="При создании проекта Nota ищет регулярные акценты на 3 или 4 доли. Если данных мало, используются 4/4 и начальный темп 120 BPM. Размеры с восьмыми выберите вручную. BPM обозначает четверти в минуту."
        >
          <select
            value={meterLabel(project)}
            onChange={(e) => {
              const [meter, unit] = e.target.value.split('/').map(Number)
              commit({ ...project, meter, beatType: unit === 8 ? 8 : 4 })
            }}
          >
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i}>{i + 1}/4</option>
            ))}
            {[3, 6, 9, 12].map((m) => (
              <option key={m + 'e'}>{m}/8</option>
            ))}
          </select>
        </Field>
        <Field
          name="Инструмент"
          help="Выбирает тембр синтеза и инструмент MIDI. Для нового распознавания нажмите «Анализ» и выберите режим. Выбор «Ударные» переключает дорожку на звуки ударных."
        >
          <select
            value={track.percussion ? 'drums' : track.program}
            onChange={(e) =>
              update(
                e.target.value === 'drums'
                  ? { percussion: true }
                  : { percussion: false, program: +e.target.value },
              )
            }
          >
            <option value="drums">Ударные</option>
            {Object.entries({
              0: 'Фортепиано',
              24: 'Классика',
              25: 'Акустика',
              27: 'Электро',
              30: 'Перегруз',
              33: 'Бас',
              40: 'Скрипка',
              53: 'Вокал',
              80: 'Синтезатор',
            }).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      </section>
      {!track.percussion && (
        <section>
          <h3>Нотная запись</h3>
          <Field
            name="Ключи"
            help="Для фортепиано автоматически показываются два стана. Верхний читается в скрипичном ключе, нижний в басовом. Можно оставить один ключ для всей дорожки."
          >
            <select
              value={track.staffMode ?? ''}
              onChange={(e) =>
                update({ staffMode: (e.target.value as 'treble' | 'bass' | 'grand') || undefined })
              }
            >
              <option value="">Авто</option>
              <option value="grand">Два ключа</option>
              <option value="treble">Скрипичный</option>
              <option value="bass">Басовый</option>
            </select>
          </Field>
          {staffMode(track) === 'grand' && (
            <Field
              name="Разделение"
              help="Указанная нота и всё, что выше, попадёт на верхний стан. Нижние ноты попадут на басовый. Это граница по высоте. Для отдельной ноты её можно изменить в поле «Стан ноты»."
            >
              <select
                value={track.splitPitch ?? 60}
                onChange={(e) => update({ splitPitch: Number(e.target.value) })}
              >
                {Array.from({ length: 25 }, (_, i) => (
                  <option key={i} value={48 + i}>
                    {label(i + 48)}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </section>
      )}
      {!track.percussion && (
        <section>
          <h3>Аппликатура</h3>
          <select
            aria-label="Строй"
            value={preset ?? ''}
            onChange={(e) => configure({ tuning: tunings[e.target.value] })}
          >
            <option disabled value="">
              Свой строй
            </option>
            {Object.keys(tunings).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <Field name="Лады">
            <Num
              label="Лады"
              min={Math.max(1, g.capo)}
              max={36}
              value={g.frets}
              onChange={(frets) => configure({ frets })}
            />
          </Field>
          <Field name="Каподастр">
            <Num
              label="Каподастр"
              max={Math.min(24, g.frets)}
              value={g.capo}
              onChange={(capo) => configure({ capo })}
            />
          </Field>
          <Field
            name="Растяжка"
            help="Наибольшее расстояние в ладах между одновременно зажатыми нотами. Уменьшите значение для более компактных аккордов. Открытые струны не учитываются."
          >
            <Num
              label="Растяжка"
              max={24}
              value={g.stretch}
              onChange={(stretch) => configure({ stretch })}
            />
          </Field>
          <Field
            name="Позиция"
            help="Лад, около которого Nota старается подобрать аппликатуру. Если нужные ноты там недоступны, рука может сместиться."
          >
            <Num
              label="Позиция"
              max={36}
              value={g.position}
              onChange={(position) => configure({ position })}
            />
          </Field>
          <Field
            name="Открытые струны"
            help="Если включено, Nota чаще выбирает струны без зажатого лада. Если выключено, такие позиции всё ещё возможны."
          >
            <input
              type="checkbox"
              checked={g.preferOpen}
              onChange={(e) => configure({ preferOpen: e.target.checked })}
            />
          </Field>
          <details>
            <summary>Свой строй</summary>
            <div className="stack">
              {g.tuning.map((p, i) => (
                <Field key={i} name={g.tuning.length - i + ' · ' + label(p)}>
                  <Num
                    label={'Струна ' + (g.tuning.length - i)}
                    value={p}
                    max={127}
                    onChange={(value) =>
                      configure({ tuning: g.tuning.map((v, j) => (i === j ? value : v)) })
                    }
                  />
                </Field>
              ))}
            </div>
          </details>
        </section>
      )}
    </aside>
  )
}
