import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { buildBank } from './instrument-bank.mjs'

const bank = await readFile(new URL('../assets/soundfonts/Nota.sf2', import.meta.url))
const programs = [0, 24, 25, 27, 30, 33, 40, 53, 80]
const zones = 21

// Parse the published RIFF records independently of the Web Audio reader.
function chunks(data) {
  const result = new Map()
  let offset = 0
  while (offset < data.length) {
    const id = data.toString('ascii', offset, offset + 4)
    const length = data.readUInt32LE(offset + 4)
    const end = offset + 8 + length
    assert.ok(end <= data.length, id)
    const payload = data.subarray(offset + 8, end)
    const list = id === 'LIST' || id === 'RIFF'
    const key = list ? payload.toString('ascii', 0, 4) : id
    assert.ok(!result.has(key), key)
    result.set(key, list ? chunks(payload.subarray(4)) : payload)
    offset = end + (length % 2)
  }
  assert.equal(offset, data.length)
  return result
}

const sf = chunks(bank).get('sfbk')
const tables = sf.get('pdta')
const pcm = sf.get('sdta').get('smpl')
const headers = tables.get('shdr')

test('the checked-in SoundFont 2.01 is reproducible and self-contained', () => {
  assert.ok(bank.equals(buildBank()), 'Regenerate with node scripts/instrument-bank.mjs')
  assert.deepEqual(sf.get('INFO').get('ifil'), Buffer.from([2, 0, 1, 0]))
  assert.deepEqual(
    [...tables.keys()],
    ['phdr', 'pbag', 'pmod', 'pgen', 'inst', 'ibag', 'imod', 'igen', 'shdr'],
  )
  for (const [table, size, marker] of [
    ['phdr', 38, 'EOP'],
    ['inst', 22, 'EOI'],
    ['shdr', 46, 'EOS'],
  ]) {
    const data = tables.get(table)
    assert.equal(data.length, (programs.length * (table === 'shdr' ? zones : 1) + 1) * size)
    assert.equal(data.toString('ascii', data.length - size, data.length - size + 3), marker)
  }
})

test('each bank-zero preset covers all MIDI keys exactly once with the nearest root', () => {
  const phdr = tables.get('phdr'),
    pbag = tables.get('pbag'),
    pgen = tables.get('pgen')
  const inst = tables.get('inst'),
    ibag = tables.get('ibag'),
    igen = tables.get('igen')
  for (const [i, program] of programs.entries()) {
    assert.equal(phdr.readUInt16LE(i * 38 + 20), program)
    assert.equal(phdr.readUInt16LE(i * 38 + 22), 0)
    assert.equal(phdr.readUInt16LE(i * 38 + 24), i)
    assert.equal(pbag.readUInt16LE(i * 4), i)
    assert.equal(pgen.readUInt16LE(i * 4), 41)
    assert.equal(pgen.readUInt16LE(i * 4 + 2), i)
    assert.equal(inst.readUInt16LE(i * 22 + 20), i * zones)
    let key = 0
    for (let j = 0; j < zones; j++) {
      const sample = i * zones + j
      const first = ibag.readUInt16LE(sample * 4) * 4
      const last = ibag.readUInt16LE((sample + 1) * 4) * 4 - 4
      assert.equal(igen.readUInt16LE(first), 43) // keyRange
      assert.equal(igen[first + 2], key)
      const root = 6 * (j + 1)
      assert.equal(igen[first + 3], Math.min(root + 3, 127))
      key = igen[first + 3] + 1
      assert.equal(igen.readUInt16LE(last - 4), 54) // sampleModes
      assert.equal(igen.readUInt16LE(last - 2), 1)
      assert.equal(igen.readUInt16LE(last), 53) // sampleID
      assert.equal(igen.readUInt16LE(last + 2), sample)
      assert.equal(
        headers.toString('ascii', sample * 46, sample * 46 + 20).split('\0')[0],
        'P' + program + '-' + root,
      )
      assert.equal(headers[sample * 46 + 40], root)
    }
    assert.equal(key, 128)
  }
})

test('all sample loops are continuous, tuned within 0.1 cent and contain the fundamental', () => {
  let expectedStart = 0
  for (let i = 0; i < headers.length - 46; i += 46) {
    const start = headers.readUInt32LE(i + 20),
      end = headers.readUInt32LE(i + 24)
    const a = headers.readUInt32LE(i + 28),
      b = headers.readUInt32LE(i + 32)
    const rate = headers.readUInt32LE(i + 36)
    assert.equal(start, expectedStart)
    assert.ok(a >= start + 8 && b >= a + 32 && end >= b + 8)
    assert.ok(rate >= 44000 && rate <= 44200)
    assert.equal(headers.readInt8(i + 41), 0)
    assert.equal(headers.readUInt16LE(i + 44), 1) // mono
    assert.deepEqual(pcm.subarray(2 * (a - 8), 2 * (a + 8)), pcm.subarray(2 * (b - 8), 2 * (b + 8)))
    assert.deepEqual(pcm.subarray(end * 2, (end + 46) * 2), Buffer.alloc(92))
    expectedStart = end + 46
    const hz = 440 * 2 ** ((headers[i + 40] - 69) / 12)
    const cycles = Math.round(((b - a) * hz) / rate)
    const cents = 1200 * Math.log2((cycles * rate) / ((b - a) * hz))
    assert.ok(Math.abs(cents) < 0.1, 'sample ' + i / 46 + ' tuning: ' + cents)
    let harmonic = 0,
      peak = 0
    for (let n = a; n < b; n++) {
      const x = pcm.readInt16LE(2 * n)
      peak = Math.max(peak, Math.abs(x))
      harmonic += x * Math.sin((2 * Math.PI * cycles * (n - start)) / (b - a))
    }
    assert.ok(peak > 27000 && peak < 30000)
    assert.ok((2 * Math.abs(harmonic)) / (b - a) > 1000)
  }
  assert.equal(pcm.length, 2 * expectedStart)
})
