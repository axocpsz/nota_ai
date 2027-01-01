import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

// Run with the local Vite application. No samples or precomputed notes are read.
const out = 'docs/screenshots'
const scratch = out + '/.cache'
const base = process.env.NOTA_URL ?? 'http://localhost:5173'
const dimensions = [
  [1280, 720],
  [1366, 768],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
]
const scales = [1, 1.25, 1.5, 1.75]
const sweep = process.argv.includes('--matrix') || process.argv.includes('--measure-only')
const main = { width: 1600, height: 900 }
await mkdir(scratch, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const issues = []
const rows = []
const page = await browser.newPage({ viewport: main, locale: 'ru-RU' })
const cdp = await page.context().newCDPSession(page)
page.setDefaultTimeout(30000)
page.on('pageerror', (e) => issues.push(String(e)))
const ready = () =>
  page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const close = () => click('Закрыть')
const select = (name, value) =>
  page.getByRole('combobox', { name, exact: true }).selectOption(value)
const capture = async (name, fast = false) => {
  if (process.argv.includes('--measure-only')) return
  if (!fast) {
    await page.mouse.move(2, 2)
    await ready()
  }
  await page.screenshot({
    path: out + '/' + name + '.png',
    animations: fast ? 'allow' : 'disabled',
  })
  console.log('Captured', name)
}

function probe() {
  const panel = document.querySelector('dialog[open]') ?? document.querySelector('main')
  if (!panel) throw Error('Expected visible application surface')
  const overflows = []
  const focus = [...panel.querySelectorAll('button, input:not([type="hidden"]), select, summary')]
  const visible = focus.filter((el) => el.checkVisibility() && el.clientWidth)
  for (const el of visible) {
    const r = el.getBoundingClientRect()
    const label = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 40) || el.type
    if (r.x < -1 || r.right > innerWidth + 1) overflows.push(label + ': screen edge')
    // The projected corners of the rotating stage are transparent. Check
    // the visible LED folder and cards against the actual clipping parent.
    if (el.matches('button.glyph-folder')) {
      const deck = el.closest('.deck').getBoundingClientRect()
      for (const part of el.querySelectorAll('.music-card, .folder-cover, .folder-back')) {
        const bounds = part.getBoundingClientRect()
        if (
          bounds.left < deck.left ||
          bounds.right > deck.right ||
          bounds.top < deck.top ||
          bounds.bottom > deck.bottom
        )
          overflows.push(label + ': clipped artwork')
      }
    } else if (
      el.tagName === 'BUTTON' &&
      el.scrollWidth > el.clientWidth + 2 &&
      !el.classList.contains('wave-toggle')
    ) {
      overflows.push(label + ': button overflow')
    }
    if (el.matches('.workspace-bar .segments button')) {
      const text = document.createRange()
      text.selectNodeContents(el)
      if (r.width - text.getBoundingClientRect().width < 12)
        overflows.push(label + ': insufficient padding')
    }
    const bar = el.closest('.transport,.workspace-bar')
    if (bar && r.width < 18) overflows.push(label + ': narrow target')
  }
  for (const el of [
    panel,
    ...panel.querySelectorAll('.workspace-bar,.transport,footer,.deck,.modal-body'),
  ]) {
    if (el.scrollWidth > el.clientWidth + 2)
      overflows.push((el.className || el.tagName) + ': row overflow')
  }
  const rect = panel.querySelector('.nt-scroll')?.getBoundingClientRect()
  if (rect && rect.height < 95) overflows.push('editor: height ' + rect.height)
  return [innerWidth, innerHeight, devicePixelRatio, visible.length, overflows]
}

async function matrix(screen) {
  if (!sweep) return
  for (const [w, h] of dimensions)
    for (const scale of scales) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: Math.round(w / scale),
        height: Math.round(h / scale),
        deviceScaleFactor: scale,
        mobile: false,
      })
      await ready()
      const [width, height, dpr, controls, problems] = await page.evaluate(probe)
      if (dpr !== scale || Math.abs(width * scale - w) > 1 || Math.abs(height * scale - h) > 1)
        throw Error('Incorrect emulation')
      rows.push({ screen, w, h, scale, width, height, dpr, controls, problems })
      if ((w === 1280 && (scale === 1.75 || scale === 1)) || (w === 3840 && scale === 1)) {
        // Chromium's Playwright wrapper otherwise restores the original context size.
        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 85,
          fromSurface: true,
        })
        const picture = Buffer.from(data, 'base64')
        await writeFile(scratch + '/' + screen + '-' + w + '-' + scale + '.jpg', picture)
        if (!process.argv.includes('--measure-only')) {
          if (w === 1280 && scale === 1.75 && ['home', 'piano-roll'].includes(screen))
            await writeFile(out + '/' + screen + '-175.jpg', picture)
          if (w === 3840 && scale === 1 && screen === 'fretboard')
            await writeFile(out + '/fretboard-4k.jpg', picture)
        }
      }
    }
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    ...main,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await ready()
  console.log(
    'Measured',
    screen,
    rows.filter((r) => r.screen === screen && r.problems.length).length,
    'layouts with flags',
  )
  await writeFile(scratch + '/matrix.json', JSON.stringify(rows, null, 2))
}

function signal() {
  // A set of independent calibration pulses tests an extended chromatic register.
  const pitches = [52, 59, 64, 55, 61, 57, 65, 56, 62, 54, 60, 67, 53, 63, 58, 66]
  const pulses = pitches.map((m, i) => {
    const f = (440 * 2 ** ((m - 69) / 12)).toFixed(5)
    const t = '(mod(t,8)-' + i / 2 + ')'
    return (
      'if(between(' +
      t +
      ',0,0.44),' +
      (0.35 + 0.12 * (i % 5)).toFixed(2) +
      '*sin(2*PI*' +
      f +
      '*t)*sin(PI*' +
      t +
      '/0.44)*exp(-2*' +
      t +
      '),0)'
    )
  })
  return execFileSync(
    process.env.FFMPEG_PATH ?? 'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='" + pulses.join('+') + "':s=44100:d=32",
      '-c:a',
      'pcm_s16le',
      '-f',
      'wav',
      'pipe:1',
    ],
    { maxBuffer: 4000000 },
  )
}

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  if (process.argv.includes('--splash')) {
    // Capture a frame before the finite intro starts fading out.
    await page.waitForFunction(
      () => {
        const intro = document.querySelector('.splash')
        const timestamp = intro?.getAnimations()[0]?.currentTime
        return intro?.querySelector('img')?.complete && timestamp >= 280 && timestamp < 450
      },
      null,
      { timeout: 1500 },
    )
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(out + '/splash.png', Buffer.from(data, 'base64'))
  }
  await button('Открыть файл').waitFor()
  await page.locator('.splash').waitFor({ state: 'hidden' })
  await capture('home')
  await matrix('home')
  await click('Модели')
  await capture('models')
  await matrix('models')
  await close()
  await click('Настройки')
  await capture('settings')
  await matrix('settings')
  await select('Тема', 'light')
  await close()
  await capture('home-light')
  await matrix('home-light')
  await click('Настройки')
  await select('Тема', 'dark')
  await close()
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), click('Открыть файл')])
  await dialog.setFiles({ name: 'Тестовые импульсы.wav', mimeType: 'audio/wav', buffer: signal() })
  await button('Распознать ноты').waitFor()
  await select('Режим', 'electric')
  await capture('import')
  await matrix('import')
  await click('Распознать ноты')
  await page.waitForFunction(
    () => Number(document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')) >= 10,
  )
  await capture('analysis', true)
  const note = page.locator('.nt-block[data-note]').first()
  await note.waitFor({ timeout: 90000 })
  const ruler = await page.locator('.nt-ruler').boundingBox()
  await page.mouse.click(ruler.x + 260, ruler.y + 16)
  await page.locator('.nt-block[data-note]').nth(2).click()
  await capture('piano-roll')
  await matrix('piano-roll')
  await click('Разделить')
  await page.getByRole('dialog', { name: 'Разделение инструментов' }).waitFor()
  await capture('separation')
  await matrix('separation')
  await close()
  await click('Ноты')
  await capture('score')
  const overlapping = await page.locator('.nt-score-note').evaluateAll((notes) =>
    notes.some((el, i) => {
      const x = el.getBoundingClientRect().x
      return notes
        .slice(i + 1)
        .some(
          (other) =>
            other.dataset.note === el.dataset.note &&
            Math.abs(other.getBoundingClientRect().x - x) < 10,
        )
    }),
  )
  if (overlapping) issues.push('Coincident tied notes at measure boundary')
  await matrix('score')
  await click('Табы')
  await capture('tabs')
  await matrix('tabs')
  await click('Гитарный гриф')
  await capture('fretboard')
  await matrix('fretboard')
  await click('Экспорт')
  await capture('export')
  await matrix('export')
  await close()
  await click('Настройки')
  await select('Тема', 'light')
  await close()
  await capture('fretboard-light')
  await matrix('fretboard-light')
  await click('Гитарный гриф')
  await click('Piano Roll')
  await capture('piano-roll-light')
  await matrix('piano-roll-light')
  await click('Настройки')
  await select('Тема', 'dark')
  await page.getByLabel('Монохромный режим').check()
  await page.getByLabel('Уменьшить движение').check()
  await close()
  await capture('piano-roll-mono')
  await matrix('piano-roll-mono')
  for (const entry of rows.filter((r) => r.problems.length))
    issues.push(
      entry.screen + ' ' + entry.width + '×' + entry.height + ': ' + entry.problems.join(', '),
    )
  if (issues.length) throw Error(issues.join('\n'))
} catch (e) {
  await page.screenshot({ path: scratch + '/failure.png' })
  console.error(issues, await page.locator('body').innerText())
  throw e
} finally {
  await browser.close()
}
