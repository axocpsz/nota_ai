import { note, type Track, type Mode } from '../core/model'
import { reassign } from '../core/session'
import type { Clips } from './audio'
import { recognize, usesPiano, recognitionDefaults, type Recognition } from './recognition'

export function instrumentMode(t: Track): Mode {
  if (t.percussion) return 'drums'
  const modes: Record<number, Mode> = {
    0: 'piano',
    24: 'acoustic',
    25: 'acoustic',
    27: 'electric',
    30: 'electric',
    33: 'bass',
    53: 'vocal',
  }
  return modes[t.program] ?? 'poly'
}

// A user may deliberately have deleted all detected notes. Keep the raw
// detections available for recovery instead of re-populating that track.
export function unscored(t: Track, clips: Clips) {
  return !t.notes.length && !t.raw.length && !!t.audioId && clips.has(t.audioId)
}

export async function analyzeTracks(
  tracks: Track[],
  clips: Clips,
  settings: Recognition,
  cache: boolean,
  signal: AbortSignal,
  report: (fraction: number, stage: string, drums: boolean, piano: boolean) => void,
) {
  const jobs = tracks.filter((t) => unscored(t, clips))
  const updated = tracks.slice()
  const failures: string[] = []
  for (const [i, t] of jobs.entries()) {
    signal.throwIfAborted()
    const clip = clips.get(t.audioId!)!
    const mode = instrumentMode(t)
    const progress = (value: number, stage: string) =>
      report(
        (i + value) / jobs.length,
        t.name + ' · ' + (i + 1) + '/' + jobs.length + ' · ' + stage,
        mode === 'drums',
        usesPiano({ ...settings, mode }),
      )
    try {
      if (clip.peaks.some((v) => v > 0.00003)) {
        const options: Recognition = {
          ...recognitionDefaults,
          hasPiano: settings.hasPiano,
          preferPiano: settings.preferPiano,
          mode,
          thresholdMode: settings.thresholdMode,
          threshold: settings.threshold,
          attack: settings.attack,
          minDuration: settings.minDuration,
        }
        const raw = await recognize(clip, 0, clip.buffer.duration, options, cache, progress, signal)
        signal.throwIfAborted()
        updated[tracks.indexOf(t)] = {
          ...t,
          raw,
          notes: reassign(
            t,
            raw.map((n) => note(n, t.id)),
          ),
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      failures.push(t.name + ' · ' + (error instanceof Error ? error.message : String(error)))
    }
    progress(1, 'Готово')
  }
  signal.throwIfAborted()
  return { tracks: updated, failures }
}
