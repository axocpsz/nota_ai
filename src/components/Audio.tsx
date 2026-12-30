import { automaticThreshold } from '../analysis/threshold'
import { useMemo, useEffect, useRef, useState } from 'react'
import { Minus, Plus, Scissors, AudioLines } from 'lucide-react'
import { type Clip } from '../services/audio'
import { modes, clamp, timecode, type Mode } from '../core/model'
import { usesPiano, type Recognition } from '../services/recognition'
import { Field, Modal, Num, Range, Tool } from './ui'
import '../styles/audio.css'
export type Region = [number, number]
type WaveProps = {
  clip: Clip
  time: number
  seek?: (n: number) => void
  region?: Region
  change?: (region?: Region) => void
  mini?: boolean
}
export function Wave({ clip, time, seek, region, change, mini }: WaveProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const anchor = useRef<number>(0)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState(0)
  const duration = clip.buffer.duration
  const span = duration / zoom
  const left = Math.min(offset, duration - span)
  useEffect(() => {
    const canvas = ref.current!
    const draw = () => {
      const width = canvas.clientWidth,
        height = canvas.clientHeight,
        scale = devicePixelRatio
      canvas.width = Math.max(1, width * scale)
      canvas.height = Math.max(1, height * scale)
      const ctx = canvas.getContext('2d')!
      ctx.scale(scale, scale)
      ctx.fillStyle = getComputedStyle(canvas).color
      const step = mini ? 2 : 3
      const { peaks } = clip
      for (let x = 0; x < width; x += step) {
        const a = Math.floor(((left + (span * x) / width) / duration) * peaks.length)
        const b = Math.min(
          peaks.length,
          Math.ceil(((left + (span * (x + step)) / width) / duration) * peaks.length),
        )
        let peak = 0
        for (let i = a; i < b; i++) peak = Math.max(peak, peaks[i])
        const size = Math.max(1, Math.min(1, peak) * height * 0.95)
        ctx.fillRect(x, (height - size) / 2, step - 1, size)
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, { attributes: true })
    draw()
    return () => {
      observer.disconnect()
      theme.disconnect()
    }
  }, [clip, span, left, mini, duration])
  function position(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    return left + span * clamp((e.clientX - r.left) / r.width, 0, 1)
  }
  function drag(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const t = position(e)
    if (Math.abs(t - anchor.current) > span * 0.005)
      change?.([Math.min(t, anchor.current), Math.max(t, anchor.current)])
  }
  function resize(value: number) {
    setOffset(clamp(time - duration / value / 2, 0, duration - duration / value))
    setZoom(value)
  }
  return (
    <div className={'wave-wrap' + (mini ? ' mini' : '')}>
      <div className="wave">
        <canvas
          ref={ref}
          title="Щелчок — перейти. Протяните мышью для выбора фрагмента."
          onPointerDown={(e) => {
            if (!seek && !change) return
            e.currentTarget.setPointerCapture(e.pointerId)
            anchor.current = position(e)
          }}
          onPointerMove={drag}
          onPointerUp={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            drag(e)
            if (Math.abs(position(e) - anchor.current) <= span * 0.005) {
              change?.(undefined)
              seek?.(position(e))
            }
            e.currentTarget.releasePointerCapture(e.pointerId)
          }}
        />
        {region && (
          <div
            className="wave-range"
            style={{
              left: ((region[0] - left) / span) * 100 + '%',
              width: ((region[1] - region[0]) / span) * 100 + '%',
            }}
          />
        )}
        {!mini && (
          <div className="wave-cursor" style={{ left: ((time - left) / span) * 100 + '%' }} />
        )}
      </div>
      {!mini && (
        <div className="wave-meta">
          <small>
            {region ? timecode(region[0]) + ' — ' + timecode(region[1]) : timecode(duration)}
          </small>
          {region && <button onClick={() => change?.()}>Сбросить</button>}
          <div className="grow" />
          {zoom > 1 && (
            <Range
              label="Прокрутка записи"
              value={left}
              min={0}
              max={duration - span}
              step={0.001}
              onChange={setOffset}
            />
          )}
          <Tool label="Уменьшить волну" disabled={zoom <= 1} onClick={() => resize(zoom / 2)}>
            <Minus />
          </Tool>
          <small>×{zoom}</small>
          <Tool label="Увеличить волну" disabled={zoom >= 64} onClick={() => resize(zoom * 2)}>
            <Plus />
          </Tool>
        </div>
      )}
    </div>
  )
}
const modeHelp: Record<Mode, string> = {
  auto: 'Если установлена Piano CRNN, режим «Авто» ориентирован на фортепиано. Иначе используется Basic Pitch. Для других инструментов укажите профиль вручную.',
  mono: 'Для мелодии без аккордов. В каждый момент Nota выбирает одну наиболее заметную ноту. Если теряются звуки аккорда, выберите «Полифония».',
  poly: 'Для аккордов и нескольких голосов. Basic Pitch ищет сразу несколько высот. Если в записи играет группа, ноты разных инструментов попадут на одну дорожку.',
  electric:
    'Для отдельной партии электрогитары. Nota отсекает часть обертонов, которые можно принять за ноты, и ищет подтяжки и вибрато по изменениям высоты звука.',
  acoustic:
    'Для чистой гитары, переборов и аккордов. Nota ограничивает диапазон высот и ищет изменения тона на струнах. Проверьте строй в разделе «Аппликатура».',
  bass: 'Для басовой партии. Nota ограничивает поиск низким и средним регистром. Для новой дорожки выбран четырёхструнный бас. Строй можно изменить в инспекторе.',
  piano:
    'Для аккордов и мелодии на фортепиано. Поиск одновременных нот в диапазоне 88 клавиш. Партии обеих рук попадут на одну дорожку. В «Нотах» у фортепиано два ключа с разделением по высоте.',
  vocal:
    'Для сольного голоса. Nota отслеживает одну ведущую ноту в диапазоне вокала. Для нескольких голосов попробуйте «Полифония».',
  drums:
    'Nota ищет резкие всплески громкости и по частотам определяет тип удара. Этот способ работает без нейросети и не даёт процента уверенности.',
}

type ImportProps = {
  batch?: () => void
  batchCount: number
  clip: Clip
  region?: Region
  change: (r?: Region) => void
  options: Recognition
  set: (opt: Recognition) => void
  start: () => void
  skip: () => void
  close: () => void
  crop: () => void
  retry: boolean
}
export function ImportAudio({
  batch,
  batchCount,
  clip,
  region,
  change,
  options,
  set,
  start,
  skip,
  close,
  crop,
  retry,
}: ImportProps) {
  const [time, seek] = useState(region?.[0] ?? 0)
  const audio = useRef<HTMLAudioElement>(null)
  const drums = options.mode === 'drums'
  const thresholdLabel = drums ? 'Порог атаки' : 'Порог уверенности'
  const automatic = !drums && options.thresholdMode === 'auto'
  const suggested = useMemo(
    () =>
      automaticThreshold(
        clip.peaks,
        clip.buffer.duration,
        region?.[0] ?? 0,
        region?.[1] ?? clip.buffer.duration,
      ),
    [clip, region],
  )
  const threshold = drums ? options.attack : automatic ? suggested : options.threshold
  const thresholdValue = Math.round(threshold * 100) + ' %'
  const patch = (part: Partial<Recognition>) => set({ ...options, ...part })
  return (
    <Modal title={retry ? 'Повторный анализ' : 'Импорт аудио'} className="import" close={close}>
      <div className="row">
        <AudioLines />
        <h3>{clip.file.name}</h3>
      </div>
      <small>
        {clip.buffer.sampleRate} Гц · {clip.buffer.numberOfChannels === 1 ? 'Моно' : 'Стерео'} · ≈{' '}
        {clip.bitrate} кбит/с
      </small>
      <Wave
        clip={clip}
        time={time}
        seek={(t) => {
          seek(t)
          audio.current!.currentTime = t
        }}
        region={region}
        change={change}
      />
      <audio
        ref={audio}
        src={clip.url}
        controls
        onTimeUpdate={(e) => seek(e.currentTarget.currentTime)}
      />
      {region ? (
        <div className="row">
          <Scissors size={15} />
          <p>Анализ только выделения</p>
          <div className="grow" />
          {!retry && (
            <button className="quiet" onClick={crop}>
              Обрезать
            </button>
          )}
        </div>
      ) : (
        <p>Протяните мышью по волне, чтобы выбрать фрагмент.</p>
      )}
      <Field name="Режим" help={modeHelp[options.mode]}>
        <select value={options.mode} onChange={(e) => patch({ mode: e.target.value as Mode })}>
          {Object.entries(modes).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      {(options.mode === 'auto' || options.mode === 'piano') && (
        <Field
          name="Модель нот"
          help="Piano CRNN ищет начало, конец и силу нажатия каждой клавиши. Для неё установите веса через «Модели». Basic Pitch работает с разными инструментами и требует меньше памяти."
        >
          <select
            disabled={!options.hasPiano}
            value={options.hasPiano && options.preferPiano ? 'piano' : 'basic'}
            onChange={(e) => patch({ preferPiano: e.target.value === 'piano' })}
          >
            <option value="piano" disabled={!options.hasPiano}>
              Piano CRNN
            </option>
            <option value="basic">Basic Pitch</option>
          </select>
        </Field>
      )}
      {drums && (
        <p>Для отдельной партии ударных. Поддерживаются бочка, малый барабан и закрытый хай-хэт.</p>
      )}
      {options.mode === 'electric' && (
        <div className="stack">
          <Field
            name="Компенсация перегруза"
            help="Сильный перегруз сглаживает пики сигнала. Nota делает их заметнее в копии для анализа. Если в аккорде пропадают ноты, сравните «Авто» и «Выкл.» на одном фрагменте."
          >
            <select
              value={options.overdrive}
              onChange={(e) => patch({ overdrive: e.target.value as Recognition['overdrive'] })}
            >
              <option value="off">Выкл.</option>
              <option value="auto">Авто</option>
              <option value="on">Всегда</option>
            </select>
          </Field>
          {options.overdrive === 'auto' && (
            <p>
              Nota проверит фрагмент целиком и включит компенсацию, если обнаружит перегруженные
              аккорды.
            </p>
          )}
          {options.overdrive === 'on' && (
            <p>
              Для аккордов с сильным перегрузом. На чистом звуке и одиночных нотах возможны лишние
              срабатывания.
            </p>
          )}
        </div>
      )}
      <Field
        name="Настройка порога"
        help="В режиме «Авто» Nota сравнивает тихие и громкие пики выбранного фрагмента. Чем больше разница, тем ниже порог (32–44 %). Вручную задайте своё значение ползунком. Для ударных порог атаки всегда задаётся отдельно."
      >
        <select
          disabled={drums}
          value={drums ? 'manual' : options.thresholdMode}
          onChange={(e) =>
            patch({ thresholdMode: e.target.value === 'manual' ? 'manual' : 'auto' })
          }
        >
          <option value="auto">Авто</option>
          <option value="manual">Вручную</option>
        </select>
      </Field>
      <Field
        name={thresholdLabel + ' · ' + thresholdValue}
        helpLabel={thresholdLabel}
        help={
          drums
            ? 'Задаёт, насколько резко должна вырасти громкость, чтобы Nota отметила удар. Уменьшите порог, если пропадают тихие удары. Увеличьте, если появляются лишние.'
            : usesPiano(options)
              ? 'Piano CRNN оценивает начало нажатия. Повысьте порог, если есть лишние ноты. Понизьте, если пропадают тихие. Процент не показывает точность распознавания.'
              : 'Nota пропускает ноты со средней оценкой модели ниже порога. Повысьте порог, если есть лишние ноты. Понизьте, если пропадают тихие. Процент не показывает точность распознавания.'
        }
      >
        <Range
          label={thresholdLabel}
          aria-valuetext={thresholdValue}
          min={0.1}
          max={0.9}
          step={0.01}
          disabled={automatic}
          value={threshold}
          onChange={(value) => patch(drums ? { attack: value } : { threshold: value })}
        />
      </Field>
      <details>
        <summary>Параметры сигнала</summary>
        <div className="stack">
          {!drums && (
            <>
              <Field
                name="Мин. длительность ноты, мс"
                help="Если длительность ноты меньше этого значения, Nota её пропустит. Уменьшите минимум для быстрой мелодии. Увеличьте, чтобы убрать случайные короткие ноты."
              >
                <Num
                  label="Мин. длительность ноты, мс"
                  min={10}
                  max={1000}
                  value={Math.round(1000 * options.minDuration)}
                  onChange={(n) => patch({ minDuration: n / 1000 })}
                />
              </Field>
              <Field
                name="Диапазон нот, Гц"
                help="Nota ищет ноты только между этими частотами в пределах выбранного режима. Сузьте диапазон, чтобы отсечь лишние ноты сверху или снизу. Для всех 88 клавиш оставьте 27–4200 Гц."
              >
                <span className="row">
                  <Num
                    label="Нижняя граница"
                    min={20}
                    max={options.maxHz - 1}
                    value={options.minHz}
                    onChange={(minHz) => patch({ minHz })}
                  />
                  —
                  <Num
                    label="Верхняя граница"
                    min={options.minHz + 1}
                    max={5000}
                    value={options.maxHz}
                    onChange={(maxHz) => patch({ maxHz })}
                  />
                </span>
              </Field>
            </>
          )}
          <Field
            name="Нормализовать уровень"
            help="Nota регулирует громкость копии по самому громкому пику фрагмента. Помогает на тихих записях, но вместе с музыкой может усилить фоновый шум. Исходный файл сохраняется без изменений."
          >
            <input
              type="checkbox"
              checked={options.normalize}
              onChange={(e) => patch({ normalize: e.target.checked })}
            />
          </Field>
          <Field
            name="Отсечь шум вне 35–7500 Гц"
            help="Фильтр ослабляет низкий гул и высокое шипение в копии для анализа. Он может ослабить и самые низкие ноты баса или фортепиано. Для чистой записи оставьте выключенным."
          >
            <input
              type="checkbox"
              checked={options.denoise}
              onChange={(e) => patch({ denoise: e.target.checked })}
            />
          </Field>
        </div>
      </details>
      {batch && (
        <details>
          <summary>Анализ пустых дорожек · {batchCount}</summary>
          <p>
            Проверить целиком все аудиодорожки без нот и исходных событий. Nota выберет профиль по
            инструменту и применит текущие пороги и минимум длительности. Выделение и остальные
            параметры этой дорожки не используются.
          </p>
          <button className="quiet" onClick={batch}>
            Распознать пустые дорожки
          </button>
        </details>
      )}
      {retry && (
        <p>
          Распознанные ноты заменят правки {region ? 'в выделении' : 'на дорожке'}. Действие можно
          отменить.
        </p>
      )}
      <div className="row">
        <button onClick={skip}>{retry ? 'Отмена' : 'Без анализа'}</button>
        <div className="grow" />
        <button className="primary" onClick={start}>
          Распознать ноты
        </button>
      </div>
    </Modal>
  )
}
export type Progress = {
  fraction: number
  stage: string
  started: number
  drums?: boolean
  piano?: boolean
}
export function Analysis({ progress, cancel }: { progress: Progress; cancel?: () => void }) {
  const { fraction, stage, started } = progress
  const eta =
    fraction > 0 ? Math.ceil(((performance.now() - started) / 1000) * (1 / fraction - 1)) : null
  return (
    <Modal title={stage} className="analysis">
      <div
        className="matrix"
        role="progressbar"
        aria-label="Прогресс"
        aria-valuenow={Math.floor(fraction * 100)}
      >
        <svg viewBox="0 0 280 140" aria-hidden>
          {Array.from({ length: 28 * 14 }, (_, i) => (
            <circle
              key={i}
              cx={5 + 10 * (i % 28)}
              cy={5 + 10 * Math.floor(i / 28)}
              r="3.3"
              fill={i < Math.round(fraction * 392) ? 'var(--accent)' : 'var(--line)'}
            />
          ))}
        </svg>
        <b>{Math.floor(fraction * 100)}%</b>
      </div>
      <div className="row">
        <small>
          {cancel
            ? progress.drums
              ? 'DSP · CPU'
              : progress.piano
                ? 'Piano CRNN · CPU'
                : 'Basic Pitch · CPU'
            : 'Локально'}
        </small>
        <div className="grow" />
        <small>{eta !== null ? 'Осталось ≈ ' + eta + ' с' : 'Подготовка…'}</small>
      </div>
      {cancel && (
        <button className="quiet" onClick={cancel}>
          Отменить анализ
        </button>
      )}
    </Modal>
  )
}
