import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

// IPC only. Each synthetic "stem" echoes the input WAV. These tests exercise
// rendering, decoding and project history without downloading model weights.
async function desktop(page: Page, wav?: string) {
  await page.addInitScript((audio) => {
    const sources = ['drums', 'bass', 'other', 'vocals']
    const models = [
      { id: 'htdemucs', name: 'HT Demucs 4', sources },
      { id: 'htdemucs_6s', name: 'HT Demucs 6', sources: [...sources, 'guitar', 'piano'] },
    ].map((model) => ({ ...model, installed: true, downloaded: 1024, size: 1024 }))
    let expected = 0
    let pending = new Blob()
    let cancel: (() => void) | undefined
    let attempts = 0
    const calls: string[] = []
    const ipc = {
      transformCallback: () => 1,
      async invoke(command: string, args: Record<string, unknown> & Uint8Array) {
        calls.push(command)
        switch (command) {
          case 'open_model_reference':
            return
          case 'storage_info':
            return { models: { path: 'D:\\Models' } }
          case 'engine_available':
            return !!audio
          case 'plugin:dialog|open':
            return 'D:\\Signal.wav'
          case 'plugin:fs|stat':
            return { size: atob(audio!).length }
          case 'plugin:fs|read_file':
            return Uint8Array.from(atob(audio!), (x) => x.charCodeAt(0)).buffer
          case 'engine_prepare':
            expected = Number(args.size)
            return
          case 'engine_append':
            pending = new Blob([pending, new Uint8Array(args)])
            return
          case 'engine_run': {
            if (args.action === 'list' || args.action === 'verify') return { models }
            if (args.action !== 'separate' || args.model !== 'htdemucs' || args.device !== 'cpu')
              throw new Error('Unexpected engine options')
            if (pending.size !== expected || (await pending.slice(0, 4).text()) !== 'RIFF')
              throw new Error('Invalid WAV transfer')
            if (attempts++ === 0) {
              const progress = args.progress as { onmessage(data: unknown): void }
              progress.onmessage({ stage: 'separate', device: 'cpu', fraction: 0.25 })
              return new Promise((_, reject) => {
                cancel = () => reject(new Error('Cancelled'))
              })
            }
            return { device: 'cpu', stems: sources.map((name) => ({ name })) }
          }
          case 'engine_cancel':
            return cancel?.()
          case 'engine_read':
            if (!sources.includes(String(args.name))) throw new Error('Unknown stem')
            return pending.slice(Number(args.offset), Number(args.offset) + 32_768).arrayBuffer()
          case 'engine_clear':
            pending = new Blob()
            return
          default:
            throw new Error('Unknown IPC command ' + command)
        }
      },
    }
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: ipc, testCalls: calls })
  }, wav)
  await page.goto('/')
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Разделение инструментов' })

test('missing Windows package explains where to install the optional engine', async ({ page }) => {
  await desktop(page)
  await page.getByRole('button', { name: 'Модели', exact: true }).click()
  const links = page.locator('.model-references a')
  await expect(links).toHaveCount(5)
  await expect(links.nth(1)).toHaveAttribute('href', 'https://github.com/EleutherAI/aria-amt')
  await links.first().click()
  expect(await page.evaluate(() => Reflect.get(window, 'testCalls'))).toContain(
    'open_model_reference',
  )
  await page.getByRole('button', { name: /Модели разделения/ }).click()
  await expect(dialog(page)).toContainText('Распакуйте папку nota-engine рядом с nota.exe')
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Закрыть' }).click()
  await expect(page.getByRole('button', { name: /Модели разделения/ })).toBeVisible()
})

test('mock IPC checks cancellation, cleanup, stem decoding and undo', async ({ page }, info) => {
  const path = info.outputPath('signal.wav')
  execFileSync(process.env.FFMPEG_PATH ?? 'ffmpeg', [
    '-nostdin',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=44100:duration=1',
    path,
  ])
  await desktop(page, (await readFile(path)).toString('base64'))
  await page.getByRole('button', { name: 'Открыть файл', exact: true }).click()
  await page.getByRole('button', { name: 'Без анализа' }).click()
  await page.getByRole('button', { name: 'Разделить', exact: true }).click()
  const modal = dialog(page)
  await expect(modal).toContainText('D:\\Models')
  await expect(modal).toContainText('Гитара · Фортепиано')
  for (const [name, expected] of [
    ['Модель по умолчанию', /фортепиано/],
    ['Устройство', /CPU/],
    ['Лимит RAM модуля', /памят/i],
    ['Лимит VRAM', /видеопамят/i],
  ] as const) {
    const button = modal.getByRole('button', { name: 'Справка · ' + name, exact: true })
    await button.click()
    await expect(modal.getByRole('combobox', { name, exact: true })).toHaveAccessibleDescription(
      expected,
    )
    await button.press('Escape')
    await expect(modal).toBeVisible()
  }
  await modal
    .getByRole('combobox', { name: 'Модель по умолчанию', exact: true })
    .selectOption('htdemucs')
  await expect(modal).not.toContainText('Гитара · Фортепиано')
  await modal.getByRole('button', { name: 'Проверить' }).click()
  await expect(modal.getByRole('status')).toContainText('Контрольная сумма совпадает')
  await modal.getByRole('combobox', { name: 'Устройство', exact: true }).selectOption('cpu')
  await expect(modal.getByRole('combobox', { name: 'Лимит VRAM', exact: true })).toBeDisabled()
  const start = modal.getByRole('button', { name: 'Разделить запись' })
  await expect(start).toBeDisabled()
  await modal.getByRole('checkbox').check()
  await start.click()
  await expect(modal).toContainText('Разделение · CPU 25 %')
  await modal.getByRole('button', { name: 'Отменить' }).click()
  await expect(modal.getByRole('status')).toContainText('Операция отменена')
  const tracks = page.getByLabel('Название дорожки')
  await expect(tracks).toHaveCount(1)
  await start.click()
  await expect(modal).not.toBeVisible()
  await expect(page.getByRole('progressbar')).toHaveCount(0, { timeout: 50000 })
  await expect(tracks).toHaveCount(5)
  await expect(tracks.nth(1)).toHaveValue('Ударные')
  await expect(tracks.nth(4)).toHaveValue('Вокал')
  await expect(page.locator('article').nth(3).locator('small').first()).toHaveText(
    /^[1-9]\d* нот/,
    { timeout: 50000 },
  )
  const muted = page.getByTitle('Заглушить').first()
  await expect(muted).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+z')
  await expect(tracks).toHaveCount(1)
  await expect(muted).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+y')
  await expect(tracks).toHaveCount(5)
  const calls = await page.evaluate(() => Reflect.get(window, 'testCalls') as string[])
  expect(calls.filter((cmd) => cmd === 'engine_clear')).toHaveLength(2)
  expect(calls.filter((cmd) => cmd === 'engine_cancel')).toHaveLength(1)

  const count = (index: number) => page.locator('article').nth(index).locator('small').first()
  await expect(count(0)).toHaveText(/^0 нот/)
  const previous = await count(3).innerText()
  await page.getByRole('button', { name: 'Анализ', exact: true }).click()
  await page.getByText(/^Анализ пустых дорожек/).click()
  await page.getByRole('button', { name: 'Распознать пустые дорожки' }).click()
  await expect(count(0)).toHaveText(/^[1-9]\d* нот/, { timeout: 50000 })
  await expect(count(3)).toHaveText(previous)
  await page.keyboard.press('Control+z')
  await expect(count(0)).toHaveText(/^0 нот/)
  await expect(count(3)).toHaveText(previous)
})
