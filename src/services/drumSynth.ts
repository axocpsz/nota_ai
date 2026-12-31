import { recordedDrum } from './recordings'
const banks = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>()
// A short pitch sweep for the kick and filtered deterministic noise for the snares and hats.
export function drumVoice(target: AudioNode, pitch: number, velocity: number, time: number) {
  const ctx = target.context
  let bank = banks.get(ctx)
  if (!bank) {
    bank = new Map()
    banks.set(ctx, bank)
  }
  const kind = pitch < 37 ? 36 : pitch < 41 ? 38 : 42
  let buffer = recordedDrum(pitch, velocity) ?? bank.get(kind)
  if (!buffer) {
    const length = Math.floor(ctx.sampleRate * (kind === 42 ? 0.105 : 0.36))
    buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let seed = 1057,
      previous = 0
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate
      seed = (seed * 16807) % 2147483647
      const noise = seed / 1073741824 - 1
      const sample =
        kind === 36
          ? Math.sin(2 * Math.PI * (52 * t + 2 * (1 - Math.exp(-60 * t)))) * Math.exp(-14 * t)
          : kind === 38
            ? (noise * 0.66 + Math.sin(2 * Math.PI * 180 * t) * 0.34) * Math.exp(-20 * t)
            : (noise - previous) * 0.5 * Math.exp(-52 * t)
      data[i] = sample * Math.min(1, t * 1500)
      previous = noise
    }
    bank.set(kind, buffer)
  }
  const player = ctx.createBufferSource(),
    gain = ctx.createGain()
  gain.gain.value = (velocity / 127) * 0.55
  player.buffer = buffer
  player.connect(gain).connect(target)
  player.start(time)
  return player
}
