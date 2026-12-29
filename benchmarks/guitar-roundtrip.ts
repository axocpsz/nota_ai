// Closed-loop check for the packaged app, not an estimate of accuracy on recorded guitars.
import { chromium, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { newProject, note } from '../src/core/model'
import { pack, validateProject } from '../src/services/projects'
import { measures } from './metrics'

const url = new URL(process.env.NOTA_TEST_URL ?? 'http://localhost:4219')
if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw Error('Use localhost')
const path =
  process.env.CHROMIUM_PATH ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const browser = await chromium.launch({ executablePath: path })
let requests = 0
const unexpected: string[] = []
const errors: string[] = []
async function open(name: string, buffer: Buffer) {
  const page = await browser.newPage({
    locale: 'ru-RU',
    viewport: { width: 1600, height: 900 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(60000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', async (route) => {
    const req = route.request()
    const dest = new URL(req.url())
    if (!['http:', 'https:'].includes(dest.protocol)) return route.continue()
    if (dest.origin === url.origin && ['HEAD', 'GET'].includes(req.method())) {
      requests++
      return route.continue()
    }
    unexpected.push(req.method() + ' ' + dest.origin)
    return route.abort()
  })
  await page.goto(url.href)
  const [dialog] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Открыть файл', exact: true }).click(),
  ])
  await dialog.setFiles({
    name,
    buffer,
    mimeType: name.endsWith('wav') ? 'audio/wav' : 'application/octet-stream',
  })
  return page
}
async function download(page: Page, kind: 'wav' | 'json') {
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Экспорт' })
  await modal.getByLabel('Формат').selectOption(kind)
  if (kind === 'wav') await modal.getByLabel('Источник').selectOption('notes')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    modal.getByRole('button', { name: 'Экспортировать' }).click(),
  ])
  const content = await readFile(await file.path())
  await page.close()
  return content
}
const probes = [
  ...[40, 45, 50, 55, 59, 64].map((pitch, i) => ({ pitch, start: 0.25 + i, end: 0.95 + i })),
  ...[40, 47, 52, 55, 59, 64].map((pitch) => ({ pitch, start: 6.5, end: 7.8 })),
]
const results = []
try {
  for (const program of [24, 25, 27, 30]) {
    const mode = program <= 25 ? 'acoustic' : 'electric'
    const project = newProject('Calibration')
    const track = project.tracks[0]
    track.program = program
    track.notes = probes.map((n) => note({ ...n, velocity: 94, confidence: null }, track.id))
    const packed = Buffer.from(await pack(project, new Map()).arrayBuffer())
    const source = await open('Probe.nota', packed)
    const wav = await download(source, 'wav')
    const test = await open('Probe.wav', wav)
    const modal = test.getByRole('dialog', { name: 'Импорт аудио' })
    await modal.getByRole('combobox', { name: 'Режим', exact: true }).selectOption(mode)
    await modal.getByRole('button', { name: 'Распознать ноты' }).click()
    await test.locator('.nt-scroll[aria-label="Piano Roll"]').waitFor()
    const back = validateProject(JSON.parse((await download(test, 'json')).toString()))
    const raw = back.tracks[0].raw
    const single = measures(
      probes.slice(0, 6),
      raw.filter((n) => n.start < 6.25),
    )
    const chord = measures(
      probes.slice(6),
      raw.filter((n) => n.start >= 6.25),
    )
    console.error('Checked program', program, 'events', raw.length)
    results.push({ program, mode, single, chord, total: measures(probes, raw) })
  }
  console.log(
    JSON.stringify({ version: browser.version(), requests, unexpected, errors, results }, null, 2),
  )
  if (errors.length || unexpected.length) process.exitCode = 1
} finally {
  await browser.close()
}
