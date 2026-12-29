import { useEffect, useRef, useState } from 'react'
import { Minus, Plus, Scissors, AudioLines } from 'lucide-react'
import { type Clip } from '../services/audio'
import { modes, clamp, timecode } from '../core/model'
import type { Recognition } from '../services/recognition'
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
type ImportProps = {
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
      <Field name="Режим">
        <select value={options.mode} onChange={(e) => patch({ mode: e.target.value })}>
          {Object.entries(modes).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      {options.mode === 'drums' && (
        <p>
          Для отдельной партии ударных. Поиск атак и оценка спектра для бочки, малого барабана и
          закрытого хай-хэта.
        </p>
      )}
      {options.mode === 'electric' && (
        <div className="stack">
          <Field name="Компенсация перегруза">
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
              Для аккордов с сильным мягким насыщением. Решение принимается для всего выделенного
              фрагмента.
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
        name={
          (options.mode === 'drums' ? 'Порог атаки · ' : 'Порог уверенности · ') +
          Math.round(options.threshold * 100) +
          ' %'
        }
      >
        <Range
          label="Порог уверенности"
          min={0.1}
          max={0.9}
          step={0.01}
          value={options.threshold}
          onChange={(threshold) => patch({ threshold })}
        />
      </Field>
      <details>
        <summary>Параметры сигнала</summary>
        <div className="stack">
          {options.mode !== 'drums' && (
            <>
              {' '}
              <Field name="Минимум, мс">
                <Num
                  label="Минимум, мс"
                  min={10}
                  max={1000}
                  value={Math.round(1000 * options.minDuration)}
                  onChange={(n) => patch({ minDuration: n / 1000 })}
                />
              </Field>
              <Field name="Частоты, Гц">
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
          <Field name="Нормализовать уровень">
            <input
              type="checkbox"
              checked={options.normalize}
              onChange={(e) => patch({ normalize: e.target.checked })}
            />
          </Field>
          <Field name="Отсечь шум вне 35–7500 Гц">
            <input
              type="checkbox"
              checked={options.denoise}
              onChange={(e) => patch({ denoise: e.target.checked })}
            />
          </Field>
        </div>
      </details>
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
export type Progress = { fraction: number; stage: string; started: number; drums?: boolean }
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
        <small>{cancel ? (progress.drums ? 'DSP · CPU' : 'Basic Pitch · CPU') : 'Локально'}</small>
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
