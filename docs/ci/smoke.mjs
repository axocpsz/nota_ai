// The debug connection exists only in this CI subprocess and is bound to loopback.
import { assertTranscription } from './tone.mjs'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'

const server = createServer()
await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve))
const port = server.address().port
await new Promise((resolve) => server.close(resolve))
const profile = await mkdtemp(join(tmpdir(), 'nota-webview-'))
const proc = spawn(process.argv[2], [], {
  cwd: profile,
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`,
  },
  stdio: 'inherit',
})
const address = `http://127.0.0.1:${port}`
let browser
try {
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Nota exited with code ${proc.exitCode}`)
    const targets = await fetch(address + '/json/list', { signal: AbortSignal.timeout(2000) })
      .then((response) => response.json())
      .catch(() => [])
    if (
      targets.some((target) => target.type === 'page' && target.url.includes('tauri.localhost'))
    ) {
      browser = await chromium.connectOverCDP(address, { timeout: 10000 })
      break
    }
    await delay(250)
  }
  if (!browser) throw new Error('No Tauri page appeared in the WebView2 process')
  // The target may be listed by WebView2 before Playwright has received
  // the initial frame navigation. Wait for the app document on this port.
  let page
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Nota exited with code ${proc.exitCode}`)
    page = browser
      .contexts()
      .flatMap((ctx) => ctx.pages())
      .find((p) => !p.isClosed() && p.url().includes('tauri.localhost'))
    if (
      page &&
      (await page
        .getByRole('button', { name: 'Модели', exact: true })
        .isVisible()
        .catch(() => false))
    )
      break
    page = undefined
    await delay(250)
  }
  if (!page) throw new Error('The Nota home screen did not finish loading in WebView2')
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => console.error(e.message))
  await page.getByRole('button', { name: 'Модели', exact: true }).click()
  await page.getByRole('button', { name: 'Проверить целостность' }).click()
  await page.getByText('SHA-256 совпадает', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  if (process.env.NOTA_CHECK_PIANO === '1') {
    await page.getByRole('button', { name: 'Модели', exact: true }).click()
    await page.getByRole('button', { name: 'Проверить Piano CRNN', exact: true }).click()
    await page.getByText('Piano CRNN · SHA-256 совпадает').waitFor({ timeout: 60000 })
    const size = await page.evaluate(async () => {
      const weights = await window.__TAURI_INTERNALS__.invoke('read_piano')
      return weights instanceof ArrayBuffer ? weights.byteLength : 0
    })
    if (size !== 154214202) throw new Error('Invalid piano model IPC response')
    console.log('Verified SHA-256 and 154214202-byte Piano CRNN transfer in WebView2.')
  } else {
    const sourceBank = await readFile(new URL('../../assets/soundfonts/Nota.sf2', import.meta.url))
    const expected = createHash('sha256').update(sourceBank).digest('hex')
    await page.waitForFunction(() =>
      performance.getEntriesByType('resource').some(({ name }) => name.endsWith('.sf2')),
    )
    const digest = await page.evaluate(async () => {
      const resource = performance
        .getEntriesByType('resource')
        .find(({ name }) => name.endsWith('.sf2'))
      const response = await fetch(resource.name)
      if (!response.ok) throw new Error('Embedded bank is missing')
      return Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer())),
        (n) => n.toString(16).padStart(2, '0'),
      ).join('')
    })
    if (digest !== expected)
      throw new Error('Embedded SoundFont differs from the verified source bank')
    console.log('Verified the embedded SoundFont in WebView2.')
    await assertTranscription(page)
    await page.locator('.nt-scroll[aria-label="Piano Roll"]').waitFor()
    await page.getByRole('button', { name: 'Ноты', exact: true }).click()
    await page.locator('.nt-clef [data-sign="G"]').waitFor()
    await page.locator('.nt-clef [data-sign="F"]').waitFor()
    await page.locator('[data-staff="treble"] .nt-score-note').first().waitFor()
    console.log('Verified both piano clefs and the transcribed upper note.')
    await page.getByRole('button', { name: 'Падающие ноты', exact: true }).click()
    await page.locator('.pr-keys [data-key="69"]').waitFor()
    if ((await page.locator('.pr-keys button').count()) !== 88)
      throw new Error('Keyboard key count')
    // Exercise real playback through the packaged WebView rather than checking asset URLs alone.
    await page.evaluate(() => {
      const proto = AudioBufferSourceNode.prototype
      const start = proto.start
      proto.start = function (...args) {
        if (this.buffer?.sampleRate === 32000 && this.buffer.numberOfChannels === 2) {
          window.pianoFrames = this.buffer.length
          proto.start = start
        }
        return start.apply(this, args)
      }
    })
    await page.locator('.pr-keys [data-key="69"]').press('Enter')
    await page.waitForFunction(() => window.pianoFrames > 32000)
    console.log('Verified local stereo piano playback in WebView2.')
    await page.getByTitle('Развернуть режим разучивания').click()
    await page.getByTitle('Свернуть режим разучивания').click()
    console.log('Verified piano practice and 88 keys in WebView2.')
    await page.getByRole('button', { name: 'Табы', exact: true }).click()
    await page.locator('.nt-scroll[aria-label="Табулатура"]').waitFor()
    if (proc.exitCode !== null) throw new Error('Nota terminated during smoke test')
    console.log('Portable Nota opened in WebView2, model verified and editors switched.')
  }
} finally {
  await browser?.close().catch(() => {})
  if (proc.exitCode === null) proc.kill()
}
