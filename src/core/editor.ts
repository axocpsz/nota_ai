import type { Project, Track, Note } from './model'
export type EditorView = 'roll' | 'score' | 'tabs'
export type EditorProps = {
  project: Project
  track: Track
  changeClef: (mode: Track['staffMode']) => void
  view: EditorView
  selected: string[]
  time: number
  duration: number
  playing: boolean
  step: number
  zoom: number
  leftHand: boolean
  vertical: boolean
  ghost: boolean
  showFretboard: boolean
  setZoom: (zoom: number) => void
  select: (ids: string[]) => void
  seek: (seconds: number) => void
  edit: (notes: Note[], selected?: string[]) => void
  preview: (pitch: number) => void
}
