import { preparePreview, prepareTracks, recordedVoice } from './recordings'
import { clipBends } from '../core/bends'
import { preloadBank, sampleVoice } from './soundfont'
import { drumVoice } from './drumSynth'
import {
  barQuarters,
  clickQuarters,
  frequency,
  clamp,
  type Note,
  type Project,
  type Track,
} from '../core/model'
import type { Clips } from './audio'
export type SourceMode = 'original' | 'notes' | 'both'
export type Playback = {
  mode: SourceMode
  volume: number
  rate: number
  loop: boolean
  click: boolean
  transpose: number
  delay: number
  countIn: boolean
  fps: number
}
export const initialPlayback: Playback = {
  mode: 'original',
  volume: 0.85,
  rate: 1,
  loop: false,
  click: false,
  transpose: 0,
  delay: 0,
  countIn: false,
  fps: 25,
}
let context: AudioContext | undefined
function live() {
  const ctx = (context ??= new AudioContext({ latencyHint: 'interactive' }))
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}
function voice(
  target: AudioNode,
  hz: number,
  at: number,
  duration: number,
  level: number,
  program: number,
  bends?: Note['pitchBends'],
  offset = 0,
  rate = 1,
) {
  const ctx = target.context
  const gain = ctx.createGain()
  const pluck = program < 8 || (program >= 24 && program < 40)
  const take = recordedVoice(ctx, program, hz)
  const osc = take ?? sampleVoice(ctx, program, hz) ?? ctx.createOscillator()
  if ('frequency' in osc) {
    osc.type =
      program === -1 ? 'sine' : program >= 40 ? 'sawtooth' : program < 8 ? 'sine' : 'triangle'
    osc.frequency.value = hz
  }
  const first = bends?.[0]
  osc.detune.setValueAtTime(first?.time === offset ? first.semitones * 100 : 0, at)
  for (const bend of bends ?? []) {
    const dt = (bend.time - offset) / rate
    if (dt > 0)
      osc.detune.linearRampToValueAtTime(bend.semitones * 100, at + Math.min(dt, duration))
  }
  gain.gain.setValueAtTime(0, at)
  const attack = program === 40 || program === 53 ? 0.035 : pluck ? 0.004 : 0.008
  gain.gain.linearRampToValueAtTime(level, at + Math.min(attack, duration / 3))
  if (take) {
    // Preserve the recorded decay and soften quiet strikes. Dampen only after key-up.
    const release = program === 0 ? 0.32 : program === 53 ? 0.26 : program === 40 ? 0.19 : 0.14
    gain.gain.setValueAtTime(level, at + duration)
    gain.gain.setTargetAtTime(0, at + duration, release / 6)
    if (program === 0) {
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = Math.min(15500, Math.max(hz * 3, 1300 + 13000 * (level / 0.22) ** 2))
      filter.Q.value = -3
      osc.connect(filter).connect(gain)
    } else if (take.loop) {
      // Keep quiet sustained notes soft, with a brighter attack for the pulse lead.
      const tone = ctx.createBiquadFilter()
      tone.type = 'lowpass'
      const cutoff = Math.min(15000, Math.max(hz * 2.5, 1200 + 10000 * (level / 0.22) ** 2))
      tone.frequency.setValueAtTime(cutoff, at)
      if (program === 80) tone.frequency.setTargetAtTime(cutoff * 0.52, at + 0.03, 0.15)
      tone.Q.value = -2
      osc.connect(tone).connect(gain)
    } else osc.connect(gain)
    gain.connect(target)
    osc.start(at)
    osc.stop(at + duration + release)
    return osc
  }
  if (pluck)
    gain.gain.exponentialRampToValueAtTime(
      Math.max(
        0.0001,
        level *
          Math.exp(
            -duration * (program === 25 || program === 24 ? 2.3 : program === 30 ? 0.75 : 1.6),
          ),
      ),
      at + duration,
    )
  else gain.gain.setValueAtTime(level, at + duration)
  gain.gain.linearRampToValueAtTime(0, at + duration + 0.016)
  osc.connect(gain).connect(target)
  osc.start(at)
  osc.stop(at + duration + 0.02)
  return osc
}
export async function preview(pitch: number, program = 0, drums = false) {
  const ctx = live()
  await preparePreview(program, drums)
  if (drums) drumVoice(ctx.destination, pitch, 100, ctx.currentTime)
  else voice(ctx.destination, frequency(pitch), ctx.currentTime, 0.45, 0.18, program)
}
export function audible(project: Project) {
  const solo = project.tracks.some((t) => t.solo)
  return project.tracks.filter((t) => !t.mute && (!solo || t.solo))
}
function channel(target: AudioNode, track: Track) {
  const gain = target.context.createGain()
  const pan = target.context.createStereoPanner()
  gain.gain.value = track.volume
  pan.pan.value = track.pan
  gain.connect(pan).connect(target)
  return gain
}
function tone(
  target: AudioNode,
  t: Track,
  n: Note,
  origin: number,
  from: number,
  to: number,
  settings: Playback,
) {
  const start = Math.max(n.start, from)
  const time = origin + (start - from) / settings.rate + settings.delay / 1000
  const duration = (Math.min(n.end, to) - start) / settings.rate
  if (duration <= 0) return
  if (t.percussion)
    return drumVoice(target, n.pitch, n.velocity, Math.max(target.context.currentTime, time))
  return voice(
    target,
    frequency(n.pitch + settings.transpose),
    Math.max(target.context.currentTime, time),
    duration,
    (n.velocity / 127) * 0.22,
    t.program,
    clipBends(n, start, Math.min(n.end, to)),
    start,
    settings.rate,
  )
}
export async function renderMix(
  project: Project,
  clips: Clips,
  mode: SourceMode,
  start: number,
  end: number,
) {
  if (end <= start || end - start > 1800)
    throw new Error('Для экспорта выберите отрывок до 30 минут')
  if (mode !== 'original') await Promise.all([preloadBank(), prepareTracks(audible(project))])
  const ctx = new OfflineAudioContext(2, Math.ceil((end - start) * 44100), 44100)
  const settings = { ...initialPlayback, mode }
  let sound = false
  for (const track of audible(project)) {
    const output = channel(ctx.destination, track)
    const clip = clips.get(track.audioId ?? '')
    if (clip && mode !== 'notes' && clip.buffer.duration > start) {
      const src = ctx.createBufferSource()
      src.buffer = clip.buffer
      src.connect(output)
      src.start(0, start)
      sound = true
    }
    if (mode !== 'original')
      for (const n of track.notes)
        if (n.end > start && n.start < end) {
          tone(output, track, n, 0, start, end, settings)
          sound = true
        }
  }
  if (!sound) throw new Error('В выбранном диапазоне нет звучащих дорожек')
  return ctx.startRendering()
}
export class Transport {
  private cancel?: () => void
  private read?: () => number
  get active() {
    return !!this.cancel
  }
  position() {
    return this.read?.() ?? 0
  }
  stop() {
    const t = this.position()
    this.cancel?.()
    this.cancel = undefined
    this.read = undefined
    return t
  }
  play(
    project: Project,
    clips: Clips,
    settings: Playback,
    from: number,
    to: number,
    loopStart: number,
    onTick: (time: number) => void,
    onEnd: () => void,
    onError: (err: unknown) => void,
  ) {
    this.stop()
    if (to <= from) return
    const ctx = live()
    const wait = settings.mode !== 'original' && prepareTracks(audible(project))
    if (wait) {
      // Keep the transport clock stationary until the first attack can be scheduled.
      let cancelled = false
      this.cancel = () => {
        cancelled = true
      }
      this.read = () => from
      void wait
        .then(() => {
          if (!cancelled)
            this.play(project, clips, settings, from, to, loopStart, onTick, onEnd, onError)
        })
        .catch(onError)
      return
    }
    const master = ctx.createGain()
    master.gain.value = settings.volume
    master.connect(ctx.destination)
    const clicks = barQuarters(project) / clickQuarters(project)
    const beat = (60 / project.bpm) * clickQuarters(project)
    const pre = settings.countIn ? clicks * beat : 0
    const origin = ctx.currentTime + pre / settings.rate
    const media: HTMLAudioElement[] = []
    const oscillators = new Set<AudioScheduledSourceNode>()
    const trackVoice = (osc?: AudioScheduledSourceNode) => {
      if (osc) {
        oscillators.add(osc)
        osc.onended = () => oscillators.delete(osc)
      }
    }
    const queues = audible(project).map((track) => {
      const output = channel(master, track)
      const clip = clips.get(track.audioId ?? '')
      if (clip && settings.mode !== 'notes' && from < clip.buffer.duration) {
        const player = new Audio(clip.url)
        player.preservesPitch = true
        player.playbackRate = settings.rate
        player.currentTime = from
        ctx.createMediaElementSource(player).connect(output)
        media.push(player)
      }
      const events =
        settings.mode === 'original'
          ? []
          : track.notes
              .filter((n) => n.end > from && n.start < to)
              .sort((a, b) => a.start - b.start)
      return { track, output, events, index: 0 }
    })
    let finished = false
    const startMedia = () => {
      for (const m of media)
        void m.play().catch((e) => {
          if (!finished) {
            this.stop()
            onError(e)
          }
        })
    }
    const launch = window.setTimeout(startMedia, (pre * 1000) / settings.rate)
    let tick = pre ? -clicks : Math.ceil(from / beat)
    let last = -1
    const position = () => from + (ctx.currentTime - origin) * settings.rate
    this.read = () => clamp(position(), from, to)
    const pump = () => {
      if (finished) return
      const current = position()
      if (current >= to) {
        this.stop()
        if (settings.loop && loopStart < to)
          this.play(
            project,
            clips,
            { ...settings, countIn: false },
            loopStart,
            to,
            loopStart,
            onTick,
            onEnd,
            onError,
          )
        else {
          onTick(to)
          onEnd()
        }
        return
      }
      const next = current + (0.14 + Math.max(0, -settings.delay / 1000)) * settings.rate
      for (const queue of queues) {
        while (queue.events[queue.index]?.start <= next) {
          const n = queue.events[queue.index++]
          if (n.end > current)
            trackVoice(tone(queue.output, queue.track, n, origin, from, to, settings))
        }
      }
      while (tick < 0 || settings.click) {
        const at = tick < 0 ? from + tick * beat : tick * beat
        if (at > next || at >= to) break
        if (at >= current - 0.05 * settings.rate)
          trackVoice(
            voice(
              master,
              tick % clicks === 0 ? 1350 : 880,
              Math.max(ctx.currentTime, origin + (at - from) / settings.rate),
              0.032,
              0.15,
              -1,
            ),
          )
        tick++
        if (!tick && pre) tick = Math.ceil(from / beat)
      }
      if (current >= from && ctx.currentTime - last >= 1 / settings.fps) {
        last = ctx.currentTime
        for (const m of media)
          if (
            !m.paused &&
            m.readyState >= 3 &&
            current < m.duration &&
            Math.abs(m.currentTime - current) > 0.09
          )
            m.currentTime = current
        if (!document.hidden) onTick(current)
      }
    }
    const timer = window.setInterval(pump, 20)
    this.cancel = () => {
      finished = true
      clearInterval(timer)
      clearTimeout(launch)
      for (const m of media) {
        m.pause()
        m.removeAttribute('src')
        m.load()
      }
      for (const osc of oscillators) osc.stop()
      master.disconnect()
    }
    pump()
  }
}
