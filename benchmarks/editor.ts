import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { newProject, note } from '../src/core/model'
import { pack } from '../src/services/projects'

// Repeated calibration events, no recordings or copyrighted musical material.
// Run against a static production bundle, without HMR or a personal profile.
const endpoint = new URL(process.env.NOTA_TEST_URL ?? 'http://localhost:4219')
if (!['localhost', '127.0.0.1'].includes(endpoint.hostname)) throw Error('Use localhost')
const sizes = process.argv.slice(2).map(Number)
if (!sizes.length) sizes.push(240, 7200, 28800)
if (!sizes.every((n) => Number.isSafeInteger(n) && n > 0 && n <= 100000))
  throw Error('Use 1 to 100000 events')
const path =
  process.env.CHROMIUM_PATH ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const browser = await chromium.launch({ executablePath: path })
const results = []
const ms = (start: number) => Math.round(performance.now() - start)
try {
  for (const size of sizes) {
    const project = newProject('Calibration')
    const t = project.tracks[0]
    for (let i = 0; i < size; i++) {
      const start = i / 4
      t.notes.push(
        note(
          {
            pitch: 64,
            velocity: 90,
            confidence: null,
            start,
            end: start + 0.19,
            string: 1,
            fret: 0,
          },
          t.id,
        ),
      )
    }
    const buffer = Buffer.from(await pack(project, new Map()).arrayBuffer())
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'ru-RU' })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const cdp = await page.context().newCDPSession(page)
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 104857.6) / 10
    }
    const settle = () =>
      page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
    page.setDefaultTimeout(90000)
    await page.goto(endpoint.href)
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Открыть файл', exact: true }).click(),
    ])
    const base = await heap()
    const before = performance.now()
    await chooser.setFiles({
      name: 'Calibration.nota',
      mimeType: 'application/octet-stream',
      buffer,
    })
    const roll = page.locator('.nt-scroll[aria-label="Piano Roll"]')
    const notes = page.locator('.nt-block[data-note]')
    await notes.first().waitFor()
    await settle()
    const openMs = ms(before)
    await page.getByText('Автосохранение', { exact: true }).first().waitFor({ state: 'attached' })
    const loaded = await heap()
    let maxBlocks = 0
    const scrollTimes = []
    for (const fraction of [0.25, 0.5, 0.75, 1, 0]) {
      const then = performance.now()
      await roll.evaluate(
        (el, f) => (el.scrollLeft = f * (el.scrollWidth - el.clientWidth)),
        fraction,
      )
      await settle()
      const visible = await notes.count()
      if (!visible || visible > 160) throw Error('Unexpected viewport count ' + visible)
      if (fraction === 1)
        await page
          .locator('[data-note="' + t.notes[size - 1].id + '"]')
          .first()
          .waitFor()
      maxBlocks = Math.max(maxBlocks, visible)
      scrollTimes.push(ms(then))
    }
    await notes.first().click()
    const edit = performance.now()
    await page.keyboard.press('ArrowUp')
    await page.locator('.nt-block[data-note]').filter({ hasText: 'F4' }).first().waitFor()
    const editMs = ms(edit)
    const undo = performance.now()
    await page.keyboard.press('Control+z')
    await page
      .locator('.nt-block[data-note]')
      .filter({ hasText: 'F4' })
      .first()
      .waitFor({ state: 'detached' })
    const undoMs = ms(undo)
    if (errors.length) throw Error(errors.join(', '))
    results.push({
      notes: size,
      seconds: size / 4,
      bytes: buffer.length,
      openMs,
      editMs,
      undoMs,
      maxBlocks,
      scrollTimes,
      baselineHeapMiB: base,
      loadedHeapMiB: loaded,
      undoHeapMiB: await heap(),
    })
    await page.close()
  }
  console.log(JSON.stringify({ version: browser.version(), results }, null, 2))
} finally {
  await browser.close()
}
