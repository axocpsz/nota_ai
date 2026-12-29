import bankUrl from '../../assets/soundfonts/Nota.sf2?url'
import { frequency } from '../core/model'

// This reader is intentionally limited to the mono, bank-zero layout emitted by
// scripts/instrument-bank.mjs. Never use it to interpret arbitrary user files.
type Region = {
  root: number
  rate: number
  start: number
  end: number
  loopStart: number
  loopEnd: number
}
type Bank = { pcm: Int16Array; programs: Map<number, Region[]> }
const invalid = () => new Error('Встроенный банк тембров повреждён')

export function parseBank(data: ArrayBuffer): Bank {
  const view = new DataView(data)
  const text = new TextDecoder()
  const tag = (i: number, n = 4) => text.decode(new Uint8Array(data, i, n))
  const u32 = (i: number) => view.getUint32(i, true)
  if (
    data.byteLength < 12 ||
    tag(0) !== 'RIFF' ||
    u32(4) !== data.byteLength - 8 ||
    tag(8) !== 'sfbk'
  )
    throw invalid()
  function part(start: number, end: number, id: string, type?: string) {
    for (let i = start; i + 8 <= end;) {
      const size = u32(i + 4)
      const next = i + 8 + size
      if (next > end) throw invalid()
      if (tag(i) === id && (!type || (size >= 4 && tag(i + 8) === type)))
        return [i + 8 + (type ? 4 : 0), next] as const
      i = next + (size % 2)
    }
    throw invalid()
  }
  const [a, b] = part(...part(12, data.byteLength, 'LIST', 'sdta'), 'smpl')
  const [from, to] = part(...part(12, data.byteLength, 'LIST', 'pdta'), 'shdr')
  if ((b - a) % 2 || (to - from) % 46 || to - from < 92 || tag(to - 46, 3) !== 'EOS')
    throw invalid()
  const pcm = new Int16Array(data, a, (b - a) / 2)
  const programs = new Map<number, Region[]>()
  for (let i = from; i < to - 46; i += 46) {
    const name = tag(i, 20).split('\0')[0]
    const match = /^P(\d{1,3})-(\d{1,3})$/.exec(name)
    if (!match) throw invalid()
    const program = Number(match[1])
    const root = view.getUint8(i + 40)
    const start = u32(i + 20),
      end = u32(i + 24),
      loopStart = u32(i + 28),
      loopEnd = u32(i + 32),
      rate = u32(i + 36)
    if (
      program > 127 ||
      root > 127 ||
      root !== Number(match[2]) ||
      view.getInt8(i + 41) !== 0 ||
      view.getUint16(i + 44, true) !== 1 ||
      end > pcm.length ||
      start > loopStart ||
      loopStart >= loopEnd ||
      loopEnd > end ||
      rate < 8000 ||
      rate > 96000
    )
      throw invalid()
    const zone = { root, rate, start, end, loopStart, loopEnd }
    const regions = programs.get(program)
    if (regions) regions.push(zone)
    else programs.set(program, [zone])
  }
  for (const regions of programs.values()) regions.sort((a, b) => a.root - b.root)
  return { pcm, programs }
}

let bank: Bank | undefined
let loading: Promise<void> | undefined
const buffers = new WeakMap<Region, AudioBuffer>()

export function preloadBank() {
  return (loading ??= fetch(bankUrl)
    .then(async (response) => {
      if (!response.ok) throw invalid()
      bank = parseBank(await response.arrayBuffer())
    })
    .catch((e) => {
      console.warn('Nota SF2 недоступен. Используется резервный синтез.', e)
    }))
}

export function sampleVoice(ctx: BaseAudioContext, program: number, hz: number) {
  const regions = bank?.programs.get(program)
  if (!regions || !bank) return
  const pitch = 69 + 12 * Math.log2(hz / 440)
  const region = regions.reduce((a, b) =>
    Math.abs(pitch - b.root) < Math.abs(pitch - a.root) - 1e-8 ? b : a,
  )
  let buffer = buffers.get(region)
  if (!buffer) {
    buffer = ctx.createBuffer(1, region.end - region.start, region.rate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = bank.pcm[region.start + i] / 32768
    buffers.set(region, buffer)
  }
  const sampler = ctx.createBufferSource()
  sampler.buffer = buffer
  sampler.loop = true
  sampler.loopStart = (region.loopStart - region.start) / region.rate
  sampler.loopEnd = (region.loopEnd - region.start) / region.rate
  sampler.playbackRate.value = hz / frequency(region.root)
  return sampler
}
