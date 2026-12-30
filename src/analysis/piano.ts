import type * as Ort from 'onnxruntime-web'
import type { AnalysisOptions, Detection } from './windows'

// Kong high-resolution transcription, Ossia ONNX. The model emits frames at
// both endpoints. Consume the 800 centre frames once and use context only
// to locate sub-frame peaks. All pending keys live across window boundaries.
const rate = 16000
const blockSize = 160000
const frameSamples = 160
const context = 100
const frames = 1001
const keys = 88
const firstKey = 21
const stride = 800 * frameSamples

interface Key {
  note: Detection
  lastSound: number
  stop?: number
}

function peak(values: Float32Array, i: number, threshold: number) {
  const centre = values[i]
  return centre >= threshold && centre > values[i - keys] && centre >= values[i + keys]
}

// Estimate the apex of a sampled triangular regression target. Symmetric
// neighbours imply a centred peak, and unequal neighbours shift by <= 5 ms.
function shift(values: Float32Array, i: number) {
  const left = values[i - keys]
  const right = values[i + keys]
  const drop = values[i] - Math.min(left, right)
  return drop > 0 ? ((right - left) / drop) * 0.005 : 0
}

export class PianoDecoder {
  private readonly options: AnalysisOptions
  private readonly active = new Map<number, Key>()
  private readonly notes: Detection[] = []
  private readonly pitches: number[] = []
  private nextOffset = 0

  constructor(options: AnalysisOptions) {
    this.options = options
    for (let pitch = firstKey; pitch < firstKey + keys; pitch++) {
      const hz = 440 * 2 ** ((pitch - 69) / 12)
      if (hz >= (options.minHz ?? 0) && hz <= (options.maxHz ?? Infinity)) {
        this.pitches.push(pitch)
      }
    }
  }

  private finish(pitch: number, state: Key, boundary: number) {
    this.active.delete(pitch)
    const { note, stop, lastSound } = state
    // Do not truncate a long sustain at an isolated, early offset peak.
    const end = stop !== undefined && Math.abs(stop - lastSound) <= 0.1 ? stop : lastSound
    note.end = Math.min(end, boundary)
    if (note.end > note.start && note.end - note.start + 1e-9 >= this.options.minDuration) {
      this.notes.push(note)
    }
  }

  async push(
    runtime: typeof Ort,
    session: Ort.InferenceSession,
    block: Float32Array,
    offset: number,
    length: number,
  ): Promise<void> {
    if (
      block.length !== blockSize ||
      block.some((x) => !Number.isFinite(x)) ||
      offset !== this.nextOffset ||
      !Number.isSafeInteger(length) ||
      length <= offset
    ) {
      throw new Error('Проверьте размер и порядок окон фортепианной модели')
    }
    const input = new runtime.Tensor('float32', block, [1, blockSize])
    try {
      const outputs = await session.run({ waveform: input })
      try {
        function matrix(name: string) {
          const tensor = outputs[name]
          if (
            !(tensor?.data instanceof Float32Array) ||
            tensor.dims.length !== 3 ||
            tensor.dims[0] !== 1 ||
            tensor.dims[1] !== frames ||
            tensor.dims[2] !== keys ||
            tensor.data.length !== frames * keys ||
            tensor.data.some((v) => !Number.isFinite(v))
          ) {
            throw new Error('Неверные выходные данные фортепианной модели: ' + name)
          }
          return tensor.data
        }
        const onset = matrix('reg_onset_output')
        const release = matrix('reg_offset_output')
        const activity = matrix('frame_output')
        const velocity = matrix('velocity_output')
        const duration = length / rate
        const threshold = Math.max(0.05, this.options.threshold)
        for (let sample = 0; sample < stride && offset + sample < length; sample += frameSamples) {
          const row = context + sample / frameSamples
          const t = (offset + sample) / rate
          for (const pitch of this.pitches) {
            const i = row * keys + pitch - firstKey
            let held = this.active.get(pitch)
            const clippedAttack = t === 0 && onset[i] >= threshold && onset[i] > onset[i + keys]
            if (peak(onset, i, threshold) || clippedAttack) {
              const start = Math.max(0, t + (clippedAttack ? 0 : shift(onset, i)))
              if (!held || start - held.note.start >= 0.035) {
                if (held) this.finish(pitch, held, start)
                const note: Detection = {
                  pitch,
                  start,
                  end: start,
                  velocity: Math.max(1, Math.min(127, Math.floor(128 * velocity[i]))),
                  confidence: Math.min(1, onset[i]),
                }
                held = { note, lastSound: start }
                this.active.set(pitch, held)
              }
            }
            if (!held) continue
            if (activity[i] >= 0.3) held.lastSound = Math.min(duration, t + 0.01)
            if (peak(release, i, 0.3) && t > held.note.start + 0.01) {
              held.stop = t + shift(release, i)
            }
            if (t - held.lastSound >= 0.05) this.finish(pitch, held, t)
          }
        }
        this.nextOffset = offset + stride
        if (this.nextOffset >= length) {
          for (const [pitch, held] of this.active) this.finish(pitch, held, duration)
        }
      } finally {
        for (const output of Object.values(outputs)) output.dispose()
      }
    } finally {
      input.dispose()
    }
  }

  result(): Detection[] {
    return this.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  }
}
