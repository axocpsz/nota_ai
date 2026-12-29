import { clamp } from '../core/model'
import { audioTypes } from './files'
export type Clip = {
  file: File
  buffer: AudioBuffer
  bitrate: number
  peaks: Float32Array
  url: string
}
export type Clips = Map<string, Clip>
const mime: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
}
export async function decode(file: File, maxMB = 1024): Promise<Clip> {
  const ext = file.name.split('.').pop()!.toLowerCase()
  if (!audioTypes.includes(ext)) throw new Error('Формат файла не поддерживается')
  if (file.size < 12) throw new Error('Файл пуст или повреждён')
  if (file.size > maxMB * 1024 ** 2) throw new Error('Размер файла превышает лимит памяти')
  const { parseBlob } = await import('music-metadata')
  const meta = await parseBlob(file, { skipCovers: true })
    .then((m) => m.format)
    .catch(() => undefined)
  const rate = meta?.sampleRate || 44100
  const channels = meta?.numberOfChannels || 2
  if (channels > 2) throw new Error('Поддерживается моно или стерео')
  if ((meta?.duration || 0) * rate * channels * 4 > maxMB * 1024 ** 2)
    throw new Error('Длина записи превышает лимит памяти для декодирования')
  const bytes = await file.arrayBuffer()
  let buffer: AudioBuffer
  const isAiff = ext === 'aiff' || ext === 'aif'
  try {
    if (isAiff) {
      const { default: read } = await import('@audio/decode-aiff')
      const pcm = read(bytes)
      buffer = new AudioBuffer({
        length: pcm.channelData[0].length,
        sampleRate: pcm.sampleRate,
        numberOfChannels: pcm.channelData.length,
      })
      pcm.channelData.forEach((v, i) => buffer.getChannelData(i).set(v))
    } else {
      buffer = await new OfflineAudioContext(1, 1, clamp(rate, 8000, 96000)).decodeAudioData(bytes)
    }
  } catch {
    throw new Error('Не удалось декодировать запись. Проверьте файл и поддержку кодека в WebView2.')
  }
  if (
    !buffer.length ||
    buffer.numberOfChannels > 2 ||
    buffer.length * buffer.numberOfChannels * 4 > maxMB * 1024 ** 2
  )
    throw new Error('Проверьте длительность и число каналов записи')
  const peaks = makePeaks(buffer)
  const url = URL.createObjectURL(isAiff ? wav(buffer) : file.slice(0, file.size, mime[ext]))
  return {
    file,
    buffer,
    url,
    peaks,
    bitrate: Math.round((meta?.bitrate || (file.size * 8) / buffer.duration) / 1000),
  }
}
export function dispose(clips: Clips) {
  for (const clip of clips.values()) URL.revokeObjectURL(clip.url)
}
export function makePeaks(buffer: AudioBuffer) {
  const step = Math.max(1, Math.ceil(buffer.length / 24000))
  const peaks = new Float32Array(Math.ceil(buffer.length / step))
  for (let i = 0; i < buffer.numberOfChannels; i++) {
    const data = buffer.getChannelData(i)
    for (let k = 0; k < data.length; k += step) {
      let peak = 0
      for (let j = k; j < Math.min(k + step, data.length); j++)
        peak = Math.max(peak, Math.abs(data[j]))
      if (!Number.isFinite(peak)) throw new Error('Повреждены отсчёты записи')
      peaks[k / step] = Math.max(peak, peaks[k / step])
    }
  }
  return peaks
}
export async function prepare(
  buffer: AudioBuffer,
  start: number,
  end: number,
  normalize: boolean,
  denoise: boolean,
) {
  const rate = 22050
  const duration = Math.min(end, buffer.duration) - start
  if (duration < 0.01) throw new Error('Выберите более длинный участок записи')
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * rate), rate)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  if (denoise) {
    const highpass = ctx.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = 35
    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 7500
    source.connect(highpass).connect(lowpass).connect(ctx.destination)
  } else source.connect(ctx.destination)
  source.start(0, start, duration)
  const samples = (await ctx.startRendering()).getChannelData(0)
  if (normalize) {
    let peak = 0
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
    const gain = Math.min(32, 0.95 / Math.max(peak, 1e-6))
    for (let i = 0; i < samples.length; i++) samples[i] *= gain
  }
  return samples
}
export function wav(buffer: AudioBuffer, start = 0, end = buffer.duration) {
  const channels = buffer.numberOfChannels,
    rate = buffer.sampleRate
  const first = Math.max(0, Math.floor(start * rate))
  const frames = Math.min(buffer.length, Math.round(end * rate)) - first
  if (frames <= 0) throw new Error('Пустой участок аудио')
  const size = frames * channels * 2
  const output = new ArrayBuffer(44 + size)
  const view = new DataView(output)
  function tag(offset: number, value: string) {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  tag(0, 'RIFF')
  view.setUint32(4, size + 36, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, size, true)
  for (let c = 0; c < channels; c++) {
    const input = buffer.getChannelData(c)
    for (let i = 0; i < frames; i++) {
      const sample = clamp(input[first + i], -1, 1)
      view.setInt16(
        44 + 2 * (i * channels + c),
        Math.round(sample * (sample < 0 ? 32768 : 32767)),
        true,
      )
    }
  }
  return new Blob([output], { type: 'audio/wav' })
}
export async function flac(buffer: AudioBuffer) {
  const { default: create } = await import('@audio/encode-flac')
  const encoder = await create({
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    frames: buffer.length,
  })
  try {
    const blocks: BlobPart[] = []
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
      buffer.getChannelData(c),
    )
    for (let i = 0; i < buffer.length; i += 65536) {
      blocks.push(
        new Uint8Array(encoder.encode(channels.map((channel) => channel.subarray(i, i + 65536)))),
      )
      if (i % 1048576 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    blocks.push(new Uint8Array(encoder.flush()))
    return new Blob(blocks, { type: 'audio/flac' })
  } finally {
    encoder.free()
  }
}
