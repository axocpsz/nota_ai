import { useState } from 'react'
import { zipSync, strToU8 } from 'fflate'
import { getEnd, type Project } from '../core/model'
import { cutProject } from '../core/session'
import { staffMode } from '../music/staff'
import { midi, musicXml, tabs, type ScoreView } from '../music'
import { flac, wav, type Clips } from '../services/audio'
import { saveFile } from '../services/files'
import { audible, renderMix, type SourceMode } from '../services/transport'
import { Field, Modal } from './ui'
import type { Region } from './Audio'
const formats = {
  mid: 'MIDI Type 1',
  smf: 'MIDI Type 0',
  musicxml: 'MusicXML',
  mxl: 'MXL',
  txt: 'Табулатура TXT',
  pdf: 'PDF · A4',
  json: 'JSON',
  wav: 'WAV',
  flac: 'FLAC',
}
type Format = keyof typeof formats
export function Export({
  project,
  clips,
  index,
  region,
  mode,
  close,
}: {
  project: Project
  clips: Clips
  index: number
  region?: Region
  mode: SourceMode
  close: () => void
}) {
  const [format, select] = useState<Format>('mid')
  const [scope, setScope] = useState<'one' | 'all' | 'mix'>('mix')
  const [range, limit] = useState(!!region)
  const [score, view] = useState<ScoreView>('score')
  const [simplify, setSimplify] = useState(false)
  const [source, listen] = useState(mode)
  const [busy, wait] = useState(false),
    [error, tell] = useState('')
  const isAudio = format === 'wav' || format === 'flac'
  const notation = ['pdf', 'txt', 'mxl', 'musicxml'].includes(format)
  const tracks =
    scope === 'one' ? [project.tracks[index]] : scope === 'mix' ? audible(project) : project.tracks
  const excludeDrums = notation && tracks.some((track) => track.percussion)
  const selected = excludeDrums ? tracks.filter((track) => !track.percussion) : tracks
  async function run() {
    wait(true)
    tell('')
    try {
      if (!selected.length) throw new Error('Нет дорожек для экспорта. Проверьте выбор и микшер.')
      const mix = {
        ...project,
        tracks:
          isAudio && scope !== 'mix'
            ? selected.map((track) => ({ ...track, mute: false, solo: false }))
            : selected,
      }
      const end = mix.tracks.reduce(
        (d, t) => Math.max(d, clips.get(t.audioId ?? '')?.buffer.duration ?? 0),
        getEnd(mix),
      )
      const [a, b] = range && region ? region : [0, end]
      const p = range && region ? cutProject(mix, a, b) : mix
      if (!isAudio && format !== 'json' && !p.tracks.some((t) => t.notes.length))
        throw new Error('В выбранном диапазоне нет нот')
      let file: Blob
      if (isAudio) {
        const pcm = await renderMix(mix, clips, source, a, b)
        file = format === 'wav' ? wav(pcm) : await flac(pcm)
      } else if (format === 'mid' || format === 'smf')
        file = new Blob([new Uint8Array(midi(p, format === 'mid' ? 1 : 0))])
      else if (format === 'pdf')
        file = await (
          await import('../services/pdf')
        ).makePdf(musicXml(p, score, simplify), p.title)
      else if (format === 'txt') file = new Blob([tabs(p)])
      else if (format === 'json') file = new Blob([JSON.stringify(p, null, 2)])
      else {
        const xml = musicXml(p, score, simplify)
        file =
          format === 'mxl'
            ? new Blob([
                new Uint8Array(
                  zipSync({
                    'META-INF/container.xml': strToU8(
                      '<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>',
                    ),
                    'score.musicxml': strToU8(xml),
                  }),
                ),
              ])
            : new Blob([xml])
      }
      if (await saveFile(file, project.title + '.' + (format === 'smf' ? 'mid' : format))) close()
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="Экспорт" close={busy ? undefined : close}>
      <Field name="Формат">
        <select
          value={format}
          onChange={(e) => {
            const next = e.target.value as Format
            if (scope !== 'one' && (format === 'json' || next === 'json'))
              setScope(next === 'json' ? 'all' : 'mix')
            select(next)
            setSimplify(next === 'pdf')
            tell('')
          }}
        >
          {Object.entries(formats).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      <Field name="Дорожки">
        <select
          value={scope}
          onChange={(e) => {
            setScope(e.target.value as typeof scope)
            tell('')
          }}
        >
          <option value="mix">По микшеру</option>
          <option value="all">Весь проект</option>
          <option value="one">{project.tracks[index].name}</option>
        </select>
      </Field>
      {excludeDrums && (
        <p role="status">Ударные пропущены. Для них доступен экспорт MIDI, аудио и JSON.</p>
      )}
      {region && (
        <Field name="Только выделенный фрагмент">
          <input type="checkbox" checked={range} onChange={() => limit(!range)} />
        </Field>
      )}
      {(format === 'mxl' || format === 'musicxml' || format === 'pdf') && (
        <Field name="Партитура">
          <select value={score} onChange={(e) => view(e.target.value as ScoreView)}>
            <option value="score">Ноты</option>
            <option value="tabs">Табы</option>
            <option value="combined">Ноты и табы</option>
          </select>
        </Field>
      )}
      {['pdf', 'musicxml', 'mxl'].includes(format) &&
        score === 'score' &&
        selected.some((t) => staffMode(t) === 'grand') && (
          <Field
            name="Упростить ритм для печати"
            help="На двух станах начала нот округляются до шестнадцатых. Для каждого аккорда берётся общая длительность до следующего вступления или короче. Это уменьшает наложения из-за педали. MIDI и проект сохраняют исходный ритм."
          >
            <input
              type="checkbox"
              checked={simplify}
              onChange={(e) => setSimplify(e.target.checked)}
            />
          </Field>
        )}
      {isAudio && (
        <Field name="Источник">
          <select value={source} onChange={(e) => listen(e.target.value as SourceMode)}>
            <option value="original">Оригинал</option>
            <option value="notes">Синтез</option>
            <option value="both">Вместе</option>
          </select>
        </Field>
      )}
      {isAudio && source !== 'original' && selected.some((t) => t.percussion) && (
        <p>
          Укажите в титрах записи: Drum samples provided by DrumGizmo.org. MuldjordKit · Lars
          Muldjord / FreePats · CC BY 4.0.
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button className="primary" disabled={busy} onClick={run}>
        {busy ? 'Подготовка…' : 'Экспортировать'}
      </button>
    </Modal>
  )
}
