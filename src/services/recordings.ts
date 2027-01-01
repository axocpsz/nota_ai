import regions from '../../assets/instruments/regions.json'
import { frequency, type Track } from '../core/model'

// Each local FLAC contains independent takes, concatenated at the original frame boundaries.
const urls = import.meta.glob('../../assets/instruments/*.flac', {
  eager: true,
  import: 'default',
  query: '?url',
}) as Record<string, string>
type Family = keyof typeof regions
type Take = { key: number; cents: number; soft: boolean; loopStart?: number; buffer: AudioBuffer }
const programs: Record<number, Family> = {
  0: 'piano',
  24: 'nylon',
  25: 'steel',
  27: 'clean',
  30: 'drive',
  33: 'bass',
  40: 'violin',
  53: 'vocal',
  80: 'synth',
}
const banks = new Map<Family, Take[]>()
const loading = new Map<Family, Promise<void>>()
const family = (program: number, drums = false) => (drums ? 'kit' : programs[program])
const forTrack = (track: Track) => family(track.program, track.percussion)

async function decode(name: Family) {
  const response = await fetch(urls['../../assets/instruments/' + name + '.flac'])
  if (!response.ok) throw Error('FLAC ' + response.status)
  const decoder = new OfflineAudioContext(2, 1, 32000)
  const pcm = await decoder.decodeAudioData(await response.arrayBuffer())
  const entries = regions[name]
  if (pcm.length !== entries.reduce((n, r) => n + r.count, 0)) throw Error('Invalid sample index')
  let start = 0
  const takes = entries.map((entry) => {
    const { key, count, cents, soft } = entry
    const loopStart = 'loopStart' in entry ? entry.loopStart : undefined
    if (loopStart !== undefined && (loopStart < 1 || loopStart >= count))
      throw Error('Invalid loop')
    const buffer = decoder.createBuffer(pcm.numberOfChannels, count, pcm.sampleRate)
    for (let i = 0; i < pcm.numberOfChannels; i++)
      buffer.copyToChannel(pcm.getChannelData(i).subarray(start, start + count), i)
    start += count
    return { key, cents, soft, loopStart, buffer }
  })
  banks.set(name, takes)
}

function prepare(name: Family) {
  let job = loading.get(name)
  if (!job) {
    job = decode(name)
      .catch((error) => {
        console.warn('Записи инструмента недоступны, включён резервный синтез.', name, error)
        banks.set(name, [])
      })
      .finally(() => loading.delete(name))
    loading.set(name, job)
  }
  return job
}

export function prepareTracks(tracks: Track[]) {
  const missing = [...new Set(tracks.map(forTrack))].filter((name) => name && !banks.has(name))
  return missing.length ? Promise.all(missing.map(prepare)) : undefined
}

export function preparePreview(program: number, drums: boolean) {
  const name = family(program, drums)
  if (name && !banks.has(name)) return prepare(name)
}

export function recordedVoice(ctx: BaseAudioContext, program: number, hz: number) {
  const takes = banks.get(programs[program])
  if (!takes?.length) return
  const pitch = 69 + 12 * Math.log2(hz / 440)
  const take = takes.reduce((a, b) =>
    Math.abs(pitch - b.key) < Math.abs(pitch - a.key) - 1e-8 ? b : a,
  )
  const source = ctx.createBufferSource()
  source.buffer = take.buffer
  if (take.loopStart !== undefined) {
    source.loopStart = take.loopStart / take.buffer.sampleRate
    source.loopEnd = take.buffer.duration
    source.loop = true
  }
  source.playbackRate.value = hz / frequency(take.key + take.cents / 100)
  return source
}

export function recordedDrum(pitch: number, velocity: number) {
  const keys: Record<number, number> = {
    35: 36,
    36: 36,
    37: 38,
    38: 38,
    39: 38,
    40: 38,
    41: 41,
    42: 42,
    43: 41,
    44: 42,
    45: 45,
    46: 46,
    47: 47,
    48: 47,
    49: 49,
    50: 50,
    51: 51,
    52: 49,
    53: 51,
    55: 49,
    57: 49,
    59: 51,
  }
  return banks.get('kit')?.find((t) => t.key === keys[pitch] && t.soft === velocity < 78)?.buffer
}
