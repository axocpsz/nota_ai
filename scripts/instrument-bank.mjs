// Original, synthetic mono timbres for Nota. No recordings or third-party banks.
// SoundFont 2.01: one bank, one instrument per preset, one sample per key zone.
import { mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const directory = new URL('../assets/soundfonts/', import.meta.url)
const roots = Array.from({ length: 21 }, (_, i) => 6 * (i + 1))
const bell = (hz, center, width) => Math.exp(-0.5 * ((hz - center) / width) ** 2)
const pluck = (h, position, slope) => Math.sin(Math.PI * position * h) / (h ** slope * position)
const presets = [
  // Program, name, attack seconds, decay seconds, sustain centibels, release seconds, partial amplitude.
  [
    0,
    'Felt Piano',
    0.003,
    2.6,
    570,
    0.21,
    (h, hz) => pluck(h, 0.123, 1.98) * (1 + 0.48 * bell(hz, 1150, 430)),
  ],
  [
    24,
    'Nylon String',
    0.005,
    1.9,
    510,
    0.12,
    (h, hz) => pluck(h, 0.285, 1.58) * (0.78 + 0.44 * bell(hz, 355, 174)),
  ],
  [
    25,
    'Steel String',
    0.002,
    2.4,
    490,
    0.16,
    (h, hz) => pluck(h, 0.17, 1.46) * (1 + 0.65 * bell(hz, 2200, 820)),
  ],
  [
    27,
    'Clean Electric',
    0.003,
    3.2,
    440,
    0.105,
    (h) => pluck(h, 0.203, 1.54) * Math.sin(Math.PI * 0.285 * h),
  ],
  [
    30,
    'Driven Electric',
    0.002,
    4.1,
    295,
    0.085,
    (h, hz) =>
      ((h % 2 ? 1 : 0.37) * (1 + 1.2 * bell(hz, 1680, 790))) / (h ** 0.94 * (1 + (hz / 4200) ** 4)),
  ],
  [33, 'Finger Bass', 0.004, 2.9, 410, 0.085, (h) => pluck(h, 0.24, 1.86) * (h === 1 ? 1.45 : 1)],
  [
    40,
    'Bowed String',
    0.037,
    0.3,
    26,
    0.24,
    (h, hz) => (1 + 1.06 * bell(hz, 510, 140) + 1.6 * bell(hz, 2820, 485)) / h ** 1.1,
  ],
  [
    53,
    'Open Vowel',
    0.06,
    0.35,
    18,
    0.28,
    (h, hz) =>
      (0.36 + 2.7 * bell(hz, 735, 114) + 1.9 * bell(hz, 1190, 138) + 0.9 * bell(hz, 2500, 215)) /
      h ** 1.24,
  ],
  [80, 'Pulse Lead', 0.006, 0.25, 30, 0.11, (h) => (h % 2 ? 1 / h : 0)],
]

function word(n) {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(n < 0 ? 65536 + n : n)
  return b
}
function dword(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
function name(s) {
  const b = Buffer.alloc(20)
  if (s.length >= b.length) throw new RangeError(s)
  b.write(s, 'ascii')
  return b
}
function chunk(id, ...parts) {
  const payload = Buffer.concat(parts)
  return Buffer.concat([
    Buffer.from(id),
    dword(payload.length),
    payload,
    Buffer.alloc(payload.length % 2),
  ])
}
function text(id, s) {
  return chunk(id, Buffer.from(s), Buffer.alloc(2 - (s.length % 2)))
}
const list = (tag, ...parts) => chunk('LIST', Buffer.from(tag), ...parts)
const timecents = (seconds) => Math.round(1200 * Math.log2(seconds))

function render(root, amplitude) {
  const hz = 440 * 2 ** ((root - 69) / 12)
  // Fit an integer number of cycles into each loop, tuning via the shdr rate.
  const cycles = Math.max(1, Math.round(hz * 0.075))
  const length = Math.round((44100 * cycles) / hz)
  const rate = Math.round((length * hz) / cycles)
  const waveform = new Float64Array(length)
  for (let h = 1; h <= 64 && h * hz < 16500; h++) {
    // Leave headroom for transposition up to the top of the zone.
    const level = amplitude(h, hz * h) * Math.min(1, (16500 - hz * h) / 4400)
    if (!level) continue
    const phase = (2 * Math.PI * cycles * h) / length
    for (let i = 0; i < length; i++) waveform[i] += level * Math.sin(i * phase)
  }
  let peak = 0
  for (const x of waveform) peak = Math.max(peak, Math.abs(x))
  const pad = 64
  const frames = pad + length + pad
  const bytes = Buffer.alloc((frames + 46) * 2)
  for (let i = 0; i < frames; i++) {
    // Only the first 48 frames have a fade. Keep both interpolation margins periodic.
    const gain = Math.min(1, i / 48)
    bytes.writeInt16LE(Math.round((waveform[i % length] / peak) * gain * 28180), i * 2)
  }
  return { bytes, rate, frames, pad, length }
}

export function buildBank() {
  const samples = [],
    phdr = [],
    pbag = [],
    pgen = [],
    inst = [],
    ibag = [],
    igen = [],
    shdr = []
  let address = 0,
    zone = 0
  for (const [instrument, preset] of presets.entries()) {
    const [program, title, attack, decay, sustain, release, amplitude] = preset
    phdr.push(name(title), word(program), word(0), word(instrument), Buffer.alloc(12))
    pbag.push(word(instrument), word(0))
    pgen.push(word(41), word(instrument))
    inst.push(name(title), word(zone))
    for (const [index, root] of roots.entries()) {
      const low = index === 0 ? 0 : root - 2
      const high = Math.min(root + 3, 127)
      const pcm = render(root, amplitude)
      samples.push(pcm.bytes)
      shdr.push(
        name('P' + program + '-' + root),
        dword(address),
        dword(address + pcm.frames),
        dword(address + pcm.pad),
        dword(address + pcm.pad + pcm.length),
        dword(pcm.rate),
        Buffer.from([root, 0]),
        word(0),
        word(1),
      )
      address += pcm.bytes.length / 2
      ibag.push(word(igen.length / 2), word(0))
      // SF2 requires keyRange first and sampleID last in a local instrument zone.
      igen.push(
        word(43),
        Buffer.from([low, high]),
        word(34),
        word(timecents(attack)),
        word(36),
        word(timecents(decay)),
        word(37),
        word(sustain),
        word(38),
        word(timecents(release)),
        word(54),
        word(1),
        word(53),
        word(zone++),
      )
    }
  }
  const count = presets.length
  phdr.push(name('EOP'), word(0), word(0), word(count), Buffer.alloc(12))
  pbag.push(word(count), word(0))
  inst.push(name('EOI'), word(zone))
  ibag.push(word(igen.length / 2), word(0))
  shdr.push(name('EOS'), Buffer.alloc(26))

  return chunk(
    'RIFF',
    Buffer.from('sfbk'),
    list(
      'INFO',
      chunk('ifil', word(2), word(1)),
      text('isng', 'EMU8000'),
      text('INAM', 'Nota Studio'),
      text('IENG', 'Nota'),
      text('ICMT', 'Original synthetic instrument samples.'),
    ),
    list('sdta', chunk('smpl', ...samples)),
    list(
      'pdta',
      chunk('phdr', ...phdr),
      chunk('pbag', ...pbag),
      chunk('pmod', Buffer.alloc(10)),
      chunk('pgen', ...pgen, Buffer.alloc(4)),
      chunk('inst', ...inst),
      chunk('ibag', ...ibag),
      chunk('imod', Buffer.alloc(10)),
      chunk('igen', ...igen, Buffer.alloc(4)),
      chunk('shdr', ...shdr),
    ),
  )
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await mkdir(directory, { recursive: true })
  await writeFile(new URL('Nota.sf2', directory), buildBank())
}
