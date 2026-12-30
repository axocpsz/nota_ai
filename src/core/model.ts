import { clipBends } from './bends'
export const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export const id = () => crypto.randomUUID()
export const label = (pitch: number) => pitches[pitch % 12] + (Math.floor(pitch / 12) - 1)
export const frequency = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)
export type Detection = {
  pitch: number
  start: number
  end: number
  velocity: number
  confidence: number | null
  pitchBends?: { time: number; semitones: number }[]
  technique?: string
  tentative?: boolean
}
export type Note = Detection & {
  id: string
  trackId: string
  frequency: number
  name: string
  octave: number
  duration: number
  string?: number
  fret?: number
  staff?: 1 | 2
  pinned?: boolean
}
export type Guitar = {
  tuning: number[]
  frets: number
  capo: number
  stretch: number
  position: number
  preferOpen: boolean
}
export type Track = {
  id: string
  name: string
  program: number
  staffMode?: 'grand' | 'treble' | 'bass'
  splitPitch?: number
  percussion?: boolean
  mute: boolean
  solo: boolean
  volume: number
  pan: number
  notes: Note[]
  raw: Detection[]
  guitar: Guitar
  audioId?: string
}
export type Project = {
  version: 1
  id: string
  title: string
  bpm: number
  meter: number
  beatType?: 4 | 8
  key: string
  tracks: Track[]
}
export const defaultGuitar = (): Guitar => ({
  tuning: [40, 45, 50, 55, 59, 64],
  frets: 24,
  capo: 0,
  stretch: 5,
  position: 3,
  preferOpen: true,
})
export function note(n: Detection & Partial<Note>, trackId: string): Note {
  const pitch = clamp(Math.round(n.pitch), 0, 127),
    start = clamp(n.start, 0, 86400 - 0.01),
    end = clamp(n.end, start + 0.01, 86400)
  return {
    ...n,
    ...(n.pitchBends ? { pitchBends: clipBends(n, start, end) } : {}),
    id: n.id ?? id(),
    pitch,
    start,
    end,
    trackId,
    velocity: clamp(Math.round(n.velocity), 1, 127),
    frequency: frequency(pitch),
    duration: end - start,
    name: pitches[pitch % 12],
    octave: Math.floor(pitch / 12) - 1,
  }
}
export const newTrack = (name = 'Гитара'): Track => ({
  id: id(),
  name,
  program: 27,
  mute: false,
  solo: false,
  volume: 0.8,
  pan: 0,
  notes: [],
  raw: [],
  guitar: defaultGuitar(),
})
export const newProject = (title = 'Новый проект'): Project => ({
  version: 1,
  id: id(),
  title,
  bpm: 120,
  meter: 4,
  key: '',
  tracks: [newTrack()],
})
export const getEnd = (project: Project) =>
  project.tracks.reduce((t, track) => track.notes.reduce((end, n) => Math.max(end, n.end), t), 0)
export function timecode(s: number) {
  const cs = Math.floor(s * 100)
  return [Math.floor(cs / 6000), Math.floor(cs / 100) % 60, cs % 100]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
export const barQuarters = (p: Project) => (p.meter * 4) / (p.beatType ?? 4)
export function clickQuarters(p: Project) {
  if (p.beatType !== 8) return 1
  return p.meter >= 6 && p.meter % 3 === 0 ? 1.5 : 0.5
}
export const meterLabel = (p: Project) => p.meter + '/' + (p.beatType ?? 4)
export const gridSeconds = (bpm: number, division: number) =>
  division > 0 ? 240 / bpm / division : 0
export function snap(t: number, step: number, strength = 100) {
  return step ? t + ((Math.round(t / step) * step - t) * strength) / 100 : t
}
export const modes = {
  auto: 'Авто',
  mono: 'Монофония',
  poly: 'Полифония',
  electric: 'Электрогитара',
  acoustic: 'Акустическая гитара',
  bass: 'Бас-гитара',
  piano: 'Фортепиано',
  vocal: 'Вокал',
  drums: 'Ударные · DSP',
}
export type Mode = keyof typeof modes
