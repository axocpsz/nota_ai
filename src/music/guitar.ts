import type { Guitar, Note } from '../core/model'

// Tuning and capo are MIDI-based, fret 0 is relative to the capo.
// The last member of tuning is physical string 1 (the high E in standard).
const standard = [40, 45, 50, 55, 59, 64]
const shifted = (delta: number, drop = false) =>
  standard.map((p, index) => p + delta - (index === 0 && drop ? 2 : 0))

export const tunings: Record<string, number[]> = {
  'E Standard': standard,
  'Eb Standard': shifted(-1),
  'D Standard': shifted(-2),
  'C Standard': shifted(-4),
  'Drop D': shifted(0, true),
  'Drop C#': shifted(-1, true),
  'Drop C': shifted(-2, true),
  'Drop B': shifted(-3, true),
  'Drop A': shifted(-5, true),
  '7 · B Standard': [35, ...standard],
  '7 · Drop A': [33, ...standard],
  '8 · F# Standard': [30, 35, ...standard],
  'Бас 4 · E Standard': [28, 33, 38, 43],
  'Бас 5 · B Standard': [23, 28, 33, 38, 43],
}

export type Position = { string: number; fret: number }

export function positions(n: Note, guitar: Guitar): Position[] {
  const out: Position[] = []
  for (let i = guitar.tuning.length - 1; i >= 0; i--) {
    const fret = n.pitch - guitar.capo - guitar.tuning[i]
    if (fret >= 0 && fret + guitar.capo <= guitar.frets)
      out.push({ string: guitar.tuning.length - i, fret })
  }
  return out
}

type Held = Position & { end: number }
type Path = { prev?: Path; position?: Position }
type State = {
  cost: number
  held: Held[]
  hand: number
  string: number
  path?: Path
}

// A barre at fret f can pass underneath higher stops, but not through
// an open string or a lower fret. Count disjoint groups independently.
function feasible(held: Held[], pos: Position, stretch: number): boolean {
  let high = pos.fret,
    low = pos.fret || Infinity
  for (const p of held) {
    if (p.string === pos.string) return false
    if (p.fret > 0) {
      high = Math.max(high, p.fret)
      low = Math.min(low, p.fret)
    }
  }
  if (high - low > stretch) return false
  if (held.length < 4) return true
  const chord = [...held, pos].sort((a, b) => a.string - b.string)
  const barres = new Set<number>()
  let fingers = 0
  for (const p of chord) {
    for (const f of barres) if (f > p.fret) barres.delete(f)
    if (p.fret && !barres.has(p.fret)) {
      fingers++
      barres.add(p.fret)
    }
  }
  return fingers <= 4
}

function stateKey(s: State): string {
  return (
    s.hand +
    '/' +
    s.string +
    '/' +
    s.held.map((p) => p.string + ':' + p.fret + ':' + p.end).join(',')
  )
}

function cost(guitar: Guitar, state: State, pos: Position, dt: number) {
  const shift = pos.fret ? Math.abs(pos.fret - state.hand) : 0
  const shiftWeight = 0.16 + 0.7 * Math.exp(-dt * 3)
  const skip = state.string ? Math.max(0, Math.abs(pos.string - state.string) - 1) : 0
  const target = pos.fret
    ? 0.31 * Math.abs(pos.fret - guitar.position)
    : guitar.preferOpen
      ? -0.8
      : 1.75
  return state.cost + target + shift * shiftWeight + 0.65 * skip
}

/** Beam-bounded Viterbi search. Silent/unassigned events remain editable;
 * they must not be forced onto an occupied string. */
export function assign(notes: Note[], guitar: Guitar): Note[] {
  const events = notes.map((n, index) => ({ n, index, choices: positions(n, guitar) }))
  for (const { n, choices } of events) {
    if (n.pinned) {
      const lock = choices.find((p) => p.string === n.string && p.fret === n.fret)
      if (lock) choices.splice(0, choices.length, lock)
    }
  }
  events.sort(
    (a, b) =>
      a.n.start - b.n.start ||
      Number(!!b.n.pinned) - Number(!!a.n.pinned) ||
      a.choices.length - b.choices.length ||
      a.n.pitch - b.n.pitch,
  )
  let states: State[] = [{ cost: 0, hand: guitar.position, string: 0, held: [] }]
  // A fixed width limits memory for long, dense transcriptions.
  const width = notes.length > 5000 ? 16 : 48
  for (let i = 0; i < events.length; i++) {
    const { n, choices } = events[i]
    const dt = i ? n.start - events[i - 1].n.start : Infinity
    const nextStart = events[i + 1]?.n.start ?? Infinity
    const frontier = new Map<string, State>()
    const add = (prev: State, score: number, pos?: Position) => {
      const held = prev.held.filter((p) => p.end > nextStart)
      if (pos && n.end > nextStart) held.push({ ...pos, end: n.end })
      const state: State = {
        cost: score,
        held,
        hand: pos?.fret || prev.hand,
        string: pos?.string ?? prev.string,
      }
      const key = stateKey(state)
      if ((frontier.get(key)?.cost ?? Infinity) > score) {
        state.path = { prev: prev.path, position: pos }
        frontier.set(key, state)
      }
    }
    for (const state of states) {
      for (const choice of choices) {
        if (feasible(state.held, choice, guitar.stretch))
          add(state, cost(guitar, state, choice, dt), choice)
      }
      // A pinned position wins over weaker overlapping guesses.
      add(state, state.cost + (n.pinned ? 1e6 : 1000 + 100 * (n.confidence ?? 1)))
    }
    states = [...frontier.values()].sort((a, b) => a.cost - b.cost).slice(0, width)
  }
  const output = notes.slice()
  let path = states[0].path
  for (let i = events.length - 1; i >= 0; i--) {
    const { n, index } = events[i]
    const p = path?.position
    const pinned = !!p && !!n.pinned && p.string === n.string && p.fret === n.fret
    output[index] = { ...n, string: p?.string, fret: p?.fret, pinned: pinned || undefined }
    path = path?.prev
  }
  return output
}
