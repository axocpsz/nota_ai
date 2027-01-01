import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { parseMidi } from 'midi-file'
import { newProject, note } from '../../src/core/model'
import { pack } from '../../src/services/projects'

async function openBend(page: Page, pitch = 69, end = 1.5) {
  const project = newProject('Bend')
  const track = project.tracks[0]
  track.notes.push(
    note(
      {
        pitch,
        start: 0,
        end,
        velocity: 100,
        confidence: null,
        pitchBends: [
          { time: 0.5, semitones: 0 },
          { time: 1, semitones: 2 },
        ],
      },
      track.id,
    ),
  )
  const buffer = Buffer.from(await pack(project, new Map()).arrayBuffer())
  const [dialog] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Открыть файл', exact: true }).click(),
  ])
  await dialog.setFiles({ name: 'Bend.nota', mimeType: 'application/octet-stream', buffer })
  await expect(page.locator('.nt-block[data-note]').first()).toBeVisible()
}

async function render(page: Page, format: 'mid' | 'wav') {
  await page.keyboard.press('Control+e')
  const modal = page.getByRole('dialog', { name: 'Экспорт' })
  await modal.getByLabel('Формат').selectOption(format)
  if (format === 'wav') await modal.getByLabel('Источник').selectOption('notes')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    modal.getByRole('button', { name: 'Экспортировать' }).click(),
  ])
  await expect(modal).not.toBeVisible()
  return readFile(await file.path())
}

// Measure the left PCM channel independently of Web Audio and the SF2 reader.
// A Hann window limits leakage between the fundamental and its harmonics.
function spectrum(wav: Buffer, start: number) {
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.toString('ascii', 36, 40)).toBe('data')
  expect(wav.readUInt16LE(20)).toBe(1)
  expect(wav.readUInt16LE(22)).toBe(2)
  expect(wav.readUInt16LE(34)).toBe(16)
  const rate = wav.readUInt32LE(24)
  expect(rate).toBe(44100)
  expect(wav.readUInt32LE(40)).toBe(1.5 * rate * 4)
  const offset = Math.round(start * rate)
  const size = Math.round(0.25 * rate)
  const samples = Float64Array.from(
    { length: size },
    (_, i) => wav.readInt16LE(44 + 4 * (offset + i)) * Math.sin((Math.PI * i) / size) ** 2,
  )
  // Single-bin Goertzel recurrence allows a 1 Hz search grid on a short window.
  function amplitude(hz: number) {
    const k = 2 * Math.cos((2 * Math.PI * hz) / rate)
    let prev = 0,
      older = 0
    for (const sample of samples) {
      const current = sample + k * prev - older
      older = prev
      prev = current
    }
    return Math.sqrt(prev ** 2 + older ** 2 - k * prev * older) / size
  }
  let peak = 0,
    frequency = 0
  for (let hz = 390; hz <= 540; hz++) {
    const value = amplitude(hz)
    if (value > peak) {
      peak = value
      frequency = hz
    }
  }
  expect(peak).toBeGreaterThan(10)
  return { frequency, harmonicRatio: amplitude(2 * frequency) / peak }
}

test('recorded instruments change timbre and keep the bend in WAV and MIDI', async ({ page }) => {
  const bank = page.waitForResponse(
    (response) => response.ok() && new URL(response.url()).pathname.endsWith('.sf2'),
  )
  const responses: string[] = []
  page.on('response', (r) => {
    if (
      r.ok() &&
      new URL(r.url()).pathname.endsWith('.flac') &&
      r.request().resourceType() === 'fetch'
    )
      responses.push(r.url())
  })
  await page.goto('/')
  expect(new URL((await bank).url()).origin).toBe(new URL(page.url()).origin)
  await openBend(page)
  const program = page.getByRole('combobox', { name: 'Инструмент', exact: true })
  await expect(program).toHaveValue('27')
  const guitar = await render(page, 'wav')
  const attack = spectrum(guitar, 0.1)
  const plateau = spectrum(guitar, 1.1)
  expect(Math.abs(attack.frequency - 440)).toBeLessThan(2)
  expect(Math.abs(plateau.frequency - 440 * 2 ** (2 / 12))).toBeLessThan(2)
  const midi = parseMidi(await render(page, 'mid'))
  const bends = midi.tracks.flat().flatMap((e) => (e.type === 'pitchBend' ? [e.value] : []))
  expect(bends.some((v) => v > 0 && v < 8191)).toBe(true)
  expect(bends.slice(-2)).toEqual([8191, 0])
  await program.selectOption('0')
  await program.blur()
  const piano = spectrum(await render(page, 'wav'), 0.1)
  await test.info().attach('wav-spectrum.json', {
    body: JSON.stringify({ attack, plateau, piano }),
    contentType: 'application/json',
  })
  expect(Math.abs(piano.frequency - 440)).toBeLessThan(2)
  for (const name of ['clean', 'piano'])
    expect(responses.some((url) => url.includes('/' + name))).toBe(true)
  // The fallback sine and triangle oscillators both lack a second harmonic.
  expect(Math.min(piano.harmonicRatio, attack.harmonicRatio)).toBeGreaterThan(0.1)
  expect(Math.abs(piano.harmonicRatio - attack.harmonicRatio)).toBeGreaterThan(0.1)
})

test('all instrument families decode locally and render distinct PCM', async ({ page }) => {
  const failed: string[] = []
  page.on('console', (m) => {
    if (m.text().includes('резервный синтез')) failed.push(m.text())
  })
  await page.goto('/')
  await openBend(page, 42)
  const program = page.getByRole('combobox', { name: 'Инструмент', exact: true })
  const signatures = new Set<string>()
  for (const number of ['0', '24', '25', '27', '30', '33', '40', '53', '80', 'drums']) {
    await program.selectOption(number)
    await program.blur()
    const audio = await render(page, 'wav')
    expect(audio.subarray(44).some((b) => b !== 0)).toBe(true)
    signatures.add(audio.subarray(3000, 3500).toString('base64'))
  }
  expect(signatures.size).toBe(10)
  expect(failed).toEqual([])
})

test('sustained FLAC instruments keep sounding past the original take', async ({ page }) => {
  const banks = new Set<string>()
  page.on('response', (r) => {
    const name = new URL(r.url()).pathname.match(/\/(violin|vocal|synth)[^/]*\.flac$/)?.[1]
    if (name && r.ok()) banks.add(name)
  })
  await page.goto('/')
  await openBend(page, 69, 7)
  const program = page.getByRole('combobox', { name: 'Инструмент', exact: true })
  for (const [value, name] of [
    ['40', 'violin'],
    ['53', 'vocal'],
    ['80', 'synth'],
  ]) {
    await program.selectOption(value)
    await program.blur()
    const audio = await render(page, 'wav')
    expect(banks.has(name)).toBe(true)
    for (let second = 1; second <= 6; second++) {
      let power = 0
      for (let i = second * 44100; i < (second + 1) * 44100; i++)
        power += audio.readInt16LE(44 + 4 * i) ** 2
      expect(Math.sqrt(power / 44100)).toBeGreaterThan(30)
    }
  }
})
