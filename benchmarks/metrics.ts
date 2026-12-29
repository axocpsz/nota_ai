export type Event = { pitch: number; start: number; end: number }
// Maximum one-to-one bipartite matching. Each repeated attack can count at most once.
function matched(reference: Event[], prediction: Event[], test: (r: Event, p: Event) => boolean) {
  const owner = Array<number>(prediction.length).fill(-1)
  function augment(index: number, seen: Set<number>): boolean {
    for (let j = 0; j < prediction.length; j++) {
      if (seen.has(j) || !test(reference[index], prediction[j])) continue
      seen.add(j)
      if (owner[j] === -1 || augment(owner[j], seen)) {
        owner[j] = index
        return true
      }
    }
    return false
  }
  return reference.reduce((n, _, i) => n + Number(augment(i, new Set())), 0)
}
export function measures(reference: Event[], prediction: Event[]) {
  const onset = (r: Event, p: Event) => Math.abs(r.start - p.start) <= 0.05
  const pitch = (r: Event, p: Event) => p.pitch === r.pitch
  const offset = (r: Event, p: Event) =>
    Math.abs(r.end - p.end) <= Math.max(0.05, 0.2 * (r.end - r.start))
  const tp = matched(reference, prediction, (r, p) => onset(r, p) && pitch(r, p) && offset(r, p))
  const n = reference.length,
    m = prediction.length
  const ratio = (n: number, d: number) => (d ? n / d : null)
  return {
    n,
    m,
    tp,
    precision: ratio(tp, m),
    recall: ratio(tp, n),
    f1: ratio(2 * tp, m + n),
    onset: ratio(matched(reference, prediction, onset), n),
    pitch: ratio(
      matched(reference, prediction, (r, p) => onset(r, p) && pitch(r, p)),
      n,
    ),
    offset: ratio(
      matched(reference, prediction, (r, p) => onset(r, p) && offset(r, p)),
      n,
    ),
  }
}
