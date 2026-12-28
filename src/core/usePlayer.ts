import { useEffect, useMemo, useRef, useState } from 'react'
import { getEnd, type Project } from './model'
import { Transport, initialPlayback, type Playback } from '../services/transport'
import type { Clips } from '../services/audio'
export type Player = ReturnType<typeof usePlayer>
export function usePlayer(
  project: Project,
  clips: Clips,
  region: [number, number] | undefined,
  performance: string,
  fail: (e: unknown) => void,
) {
  const [time, tick] = useState(0)
  const [playing, active] = useState(false)
  const [stored, update] = useState(initialPlayback)
  const engine = useRef(new Transport()).current
  const { duration, audio } = useMemo(() => {
    const audio = project.tracks.reduce(
      (t, track) => Math.max(t, clips.get(track.audioId ?? '')?.buffer.duration ?? 0),
      0,
    )
    return { duration: Math.max(getEnd(project), audio) || (240 * 4) / project.bpm, audio }
  }, [project, clips])
  const settings = useMemo<Playback>(
    () => (audio ? stored : { ...stored, mode: 'notes' }),
    [audio, stored],
  )
  const set = (change: Partial<Playback>) => update((s) => ({ ...s, ...change }))
  const stop = () => {
    engine.stop()
    active(false)
    tick(0)
  }
  const pause = () => {
    if (engine.active) tick(engine.stop())
    active(false)
  }
  const start = (from: number, pre = false) => {
    const [lo, hi] = settings.loop && region ? region : [0, duration]
    const position = from < lo || from >= hi ? lo : from
    active(true)
    engine.play(
      project,
      clips,
      {
        ...settings,
        countIn: pre && settings.countIn,
        fps: performance === 'eco' ? 12 : performance === 'quality' ? 50 : 25,
      },
      position,
      hi,
      lo,
      tick,
      () => active(false),
      (e) => {
        active(false)
        fail(e)
      },
    )
  }
  const toggle = () => (playing ? pause() : start(time, true))
  const seek = (t: number) => {
    tick(t)
    if (engine.active) start(t)
  }
  useEffect(() => {
    if (engine.active) start(engine.position())
    else tick((t) => Math.min(t, duration))
  }, [project, settings, region, performance, clips])
  useEffect(
    () => () => {
      engine.stop()
    },
    [engine],
  )
  return { time, playing, duration, audio, settings, set, stop, pause, seek, toggle }
}
