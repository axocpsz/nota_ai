import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { parseMidi } from 'midi-file'
import { unzipSync } from 'fflate'

const formats = ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac', 'aiff'] as const
type AudioFormat = (typeof formats)[number]
type FileInput = string | { name: string; mimeType: string; buffer: Buffer }

function tone(info: TestInfo, ext: AudioFormat, channels = 1, duration = 1.5) {
  const path = info.outputPath('Проверка A4.' + ext)
  // FFmpeg uses an oscillator only. No external samples are required.
  execFileSync(process.env.FFMPEG_PATH ?? 'ffmpeg', [
    '-nostdin',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=44100:duration=' + duration,
    '-ac',
    String(channels),
    path,
  ])
  return path
}

async function open(page: Page, file: FileInput) {
  const [dialog] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Открыть файл', exact: true }).click(),
  ])
  await dialog.setFiles(file)
}

const note = (page: Page) => page.locator('.nt-block[data-note]').first()

async function analyze(page: Page, file: string) {
  await open(page, file)
  await page.getByRole('button', { name: 'Распознать ноты' }).click()
  await expect(note(page)).toContainText('A4', { timeout: 30_000 })
}

async function exportFile(page: Page, format: string) {
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Экспорт' })
  await modal.getByLabel('Формат').selectOption(format)
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20_000 }),
    modal.getByRole('button', { name: 'Экспортировать' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(
    new RegExp('[.]' + (format === 'smf' ? 'mid' : format) + '$', 'i'),
  )
  await expect(modal).not.toBeVisible()
  return readFile(await download.path())
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Новый проект' })).toBeVisible()
})

for (const [i, ext] of formats.entries()) {
  test('decode ' + ext + ' and show playable local waveform', async ({ page }, info) => {
    const channels = 1 + (i % 2)
    await open(page, tone(info, ext, channels))
    const preview = page.getByRole('dialog', { name: 'Импорт аудио' })
    await expect(preview).toContainText('Проверка A4.' + ext)
    await expect(preview).toContainText('44100 Гц')
    await expect(preview).toContainText(channels === 2 ? 'Стерео' : 'Моно')
    const audio = preview.locator('audio')
    await expect
      .poll(() => audio.evaluate((a) => (a as HTMLAudioElement).duration))
      .toBeGreaterThan(1.4)
    expect(await audio.evaluate((a) => (a as HTMLAudioElement).duration)).toBeLessThan(1.6)
    const wave = preview.locator('canvas')
    await expect
      .poll(() =>
        wave.evaluate((canvas: HTMLCanvasElement) => {
          const ctx = canvas.getContext('2d')!
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
          return pixels.some((channel, i) => i % 4 === 3 && channel > 0)
        }),
      )
      .toBe(true)
    await preview.getByRole('button', { name: 'Без анализа' }).click()
    await expect(page.getByRole('button', { name: 'Анализ', exact: true })).toBeVisible()
    await expect(note(page)).toHaveCount(0)
  })
}

for (const [kind, buffer, message] of [
  ['empty', Buffer.alloc(0), 'Файл пуст или повреждён'],
  ['corrupt', Buffer.alloc(4096, 0xff), 'Не удалось декодировать запись'],
] as const) {
  test('reject ' + kind + ' WAV and allow retry', async ({ page }, info) => {
    await open(page, { name: 'invalid.wav', mimeType: 'audio/wav', buffer })
    await expect(page.getByText(message, { exact: false })).toBeVisible()
    await page
      .getByRole('dialog', { name: 'Ошибка' })
      .getByRole('button', { name: 'Закрыть' })
      .click()
    await open(page, tone(info, 'wav'))
    await expect(page.getByRole('dialog', { name: 'Импорт аудио' })).toBeVisible()
  })
}

test('recognize A4, edit, undo, export MIDI, save and reopen the embedded source', async ({
  page,
}, info) => {
  const failures: string[] = []
  page.on('pageerror', (e) => failures.push(e.message))
  const source = tone(info, 'wav')
  await analyze(page, source)
  await note(page).click()
  await expect(page.getByLabel('Высота MIDI')).toHaveValue('69')
  await page.keyboard.press('ArrowUp')
  await expect(note(page)).toContainText('A♯4')
  await page.keyboard.press('Control+z')
  await expect(note(page)).toContainText('A4')

  const midi = parseMidi(await exportFile(page, 'mid'))
  expect(midi.header.format).toBe(1)
  const events = midi.tracks.flat()
  expect(events).toContainEqual(expect.objectContaining({ type: 'noteOn', noteNumber: 69 }))
  expect(events).toContainEqual(expect.objectContaining({ type: 'noteOff', noteNumber: 69 }))
  expect(events).toContainEqual(expect.objectContaining({ type: 'setTempo' }))

  await note(page).click()
  await page.keyboard.press('ArrowUp')
  await expect(note(page)).toContainText('A♯4')
  const [project] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Сохранить проект' }).click(),
  ])
  expect(project.suggestedFilename()).toMatch(/\.nota$/i)
  const packed = await readFile(await project.path())
  expect(packed.subarray(0, 5).toString()).toBe('NOTA1')
  expect(packed.includes(await readFile(source))).toBe(true)
  await page.getByRole('button', { name: 'К проектам' }).click()
  await open(page, {
    name: project.suggestedFilename(),
    mimeType: 'application/octet-stream',
    buffer: packed,
  })
  await expect(note(page)).toContainText('A♯4')
  await page.getByRole('button', { name: 'Исходные ноты' }).click()
  await expect(note(page)).toContainText('A4')
  await page.getByRole('button', { name: 'Анализ', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Повторный анализ' })).toContainText(
    'Проверка A4.wav',
  )
  expect(failures).toEqual([])
})

test('validate MIDI 0, MusicXML, MXL, TXT, JSON and decoded waveforms', async ({ page }, info) => {
  await analyze(page, tone(info, 'mp3'))
  const smf = parseMidi(await exportFile(page, 'smf'))
  expect(smf.header.format).toBe(0)
  expect(smf.tracks).toHaveLength(1)
  expect(smf.tracks[0]).toContainEqual(expect.objectContaining({ type: 'noteOn', noteNumber: 69 }))
  const score = (await exportFile(page, 'musicxml')).toString('utf8')
  const pitch = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    return [
      doc.documentElement.localName,
      doc.querySelector('pitch step')?.textContent,
      doc.querySelector('pitch octave')?.textContent,
    ]
  }, score)
  expect(pitch).toEqual(['score-partwise', 'A', '4'])
  const mxl = unzipSync(await exportFile(page, 'mxl'))
  expect(Buffer.from(mxl['META-INF/container.xml']).toString('utf8')).toContain('score.musicxml')
  expect(Buffer.from(mxl['score.musicxml']).toString('utf8')).toBe(score)
  const json = JSON.parse((await exportFile(page, 'json')).toString('utf8'))
  expect(json.tracks[0].notes[0]).toMatchObject({ pitch: 69, name: 'A', octave: 4 })
  expect(json.tracks[0].notes[0].confidence).toBeGreaterThan(0)
  const tab = (await exportFile(page, 'txt')).toString('utf8')
  expect(tab).toMatch(/\|[-0-9]+\|/)
  for (const format of ['wav', 'flac']) {
    const data = await exportFile(page, format)
    expect(data.subarray(0, 4).toString()).toBe(format === 'wav' ? 'RIFF' : 'fLaC')
    const decoded = execFileSync(
      process.env.FFMPEG_PATH ?? 'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-ac',
        '1',
        '-ar',
        '44100',
        '-f',
        's16le',
        'pipe:1',
      ],
      { input: data },
    )
    const frames = decoded.byteLength / 2
    expect(frames / 44100).toBeGreaterThan(1.4)
    expect(frames / 44100).toBeLessThan(1.6)
    let rising = 0
    for (let i = 1; i < frames; i++)
      if (decoded.readInt16LE(2 * i - 2) <= 0 && decoded.readInt16LE(2 * i) > 0) rising++
    expect(Math.abs((rising * 44100) / frames - 440)).toBeLessThan(3)
  }
})

test('cancel inference, keep the source and verify transport and local recovery', async ({
  page,
}, info) => {
  // Hold model delivery open until Cancel. This also covers very fast machines
  // without substituting a mocked signal, model or inference result.
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\.onnx(\?.*)?$/, async (route) => {
    await hold
    await route.continue()
  })
  await open(page, tone(info, 'wav', 2, 5))
  try {
    await page.getByRole('button', { name: 'Распознать ноты' }).click()
    const analysis = page.locator('dialog.analysis[open]')
    await expect(analysis).toBeVisible()
    const area = await analysis.boundingBox()
    expect(area).toEqual({ x: 0, y: 0, ...page.viewportSize() })
    await expect(analysis.getByRole('button', { name: 'Отменить анализ' })).toBeInViewport()
    await page.getByRole('button', { name: 'Отменить анализ' }).click()
    await expect(page.getByRole('dialog', { name: 'Импорт аудио' })).toContainText(
      'Проверка A4.wav',
    )
  } finally {
    release()
  }
  await page.getByRole('button', { name: 'Без анализа' }).click()
  const clock = page.locator('output.clock')
  await page.getByRole('button', { name: 'Воспроизвести' }).click()
  await expect(clock).not.toHaveText('00:00:00')
  await page.getByRole('button', { name: 'Пауза' }).click()
  await expect(page.getByRole('button', { name: 'Воспроизвести' })).toBeVisible()
  await page.getByRole('button', { name: 'Остановить' }).click()
  await expect(clock).toHaveText('00:00:00')
  await expect(page.getByText('Автосохранение', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /^Проверка A4/ }).click()
  await expect(note(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Анализ', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Повторный анализ' })).toContainText(
    'Проверка A4.wav',
  )
})

test('export a paginated A4 score as a valid PDF', async ({ page }, info) => {
  const { PDFDocument } = await import('pdf-lib')
  await analyze(page, tone(info, 'wav'))
  const pdf = await PDFDocument.load(await exportFile(page, 'pdf'))
  expect(pdf.getTitle()).toBe('Проверка A4')
  expect(pdf.getPageCount()).toBeGreaterThan(0)
  expect(pdf.getPage(0).getWidth()).toBeCloseTo(595, 0)
  expect(pdf.getPage(0).getHeight()).toBeCloseTo(842, 0)
})

test('explain detection settings in context without changing the controls', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 731, height: 411 })
  await open(page, tone(info, 'wav'))
  const modal = page.getByRole('dialog', { name: 'Импорт аудио' })
  const help = (name: string) =>
    modal.getByRole('button', { name: 'Справка · ' + name, exact: true })
  const mode = modal.getByRole('combobox', { name: 'Режим', exact: true })
  const button = help('Режим')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await button.press('Enter')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect(mode).toHaveAccessibleDescription(/Basic Pitch/)
  const messages = new Set<string>()
  for (const value of [
    'auto',
    'mono',
    'poly',
    'electric',
    'acoustic',
    'bass',
    'piano',
    'vocal',
    'drums',
  ]) {
    await mode.selectOption(value)
    await expect(button).toHaveAccessibleDescription(/.{40}/)
    messages.add(
      await page.locator('[id="' + (await button.getAttribute('aria-controls')) + '"]').innerText(),
    )
    if (value === 'electric') {
      await help('Компенсация перегруза').click()
      await expect(modal.getByRole('combobox', { name: 'Компенсация перегруза' })).toHaveValue(
        'off',
      )
    }
    if (value === 'piano') await expect(mode).toHaveAccessibleDescription(/88 клавиш/)
  }
  expect(messages.size).toBe(9)
  await expect(mode).toHaveAccessibleDescription(/без нейросети/)
  await help('Порог атаки').click()
  await expect(modal.getByRole('slider', { name: 'Порог атаки' })).toHaveAccessibleDescription(
    /тихие удары/,
  )
  await mode.selectOption('piano')
  await expect(
    modal.getByRole('slider', { name: 'Порог уверенности' }),
  ).toHaveAccessibleDescription(/лишние ноты/)
  await expect(help('Порог атаки')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(modal).toBeVisible()
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await modal.getByText('Параметры сигнала').click()
  await help('Мин. длительность ноты, мс').click()
  await expect(
    modal.getByRole('spinbutton', { name: 'Мин. длительность ноты, мс' }),
  ).toHaveAccessibleDescription(/длительность/)
  const duration = modal.getByRole('spinbutton', { name: 'Мин. длительность ноты, мс' })
  await duration.fill('180')
  await duration.press('Escape')
  await expect(duration).toHaveValue('70')
  await expect(modal).toBeVisible()
  await help('Диапазон нот, Гц').click()
  await expect(modal.getByRole('group', { name: 'Диапазон нот, Гц' })).toHaveAccessibleDescription(
    /27–4200/,
  )
  await expect(modal.getByRole('spinbutton', { name: 'Нижняя граница' })).toHaveValue('27')
  await expect(modal.getByRole('spinbutton', { name: 'Верхняя граница' })).toHaveValue('4200')
  await help('Нормализовать уровень').click()
  const normalize = modal.getByRole('checkbox', { name: 'Нормализовать уровень' })
  await expect(normalize).toBeChecked()
  await modal.getByText('Нормализовать уровень', { exact: true }).click()
  await expect(normalize).not.toBeChecked()
  await help('Отсечь шум вне 35–7500 Гц').click()
  await expect(modal.getByRole('checkbox', { name: /Отсечь шум/ })).not.toBeChecked()
  await expect(modal.getByText(/Фильтр ослабляет/)).toBeInViewport({ ratio: 0.99 })
  expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await modal.getByRole('button', { name: 'Без анализа' }).click()
  await expect(modal).toBeHidden()
})

test('help works in settings, the editor and repeat analysis without starting playback', async ({
  page,
}, info) => {
  await page.getByRole('button', { name: 'Настройки' }).click()
  await page.getByRole('button', { name: 'Звук', exact: true }).click()
  await page.getByRole('button', { name: 'Справка · Режим обработки' }).click()
  await expect(page.getByRole('combobox', { name: 'Режим обработки' })).toHaveAccessibleDescription(
    /Demucs/,
  )
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await analyze(page, tone(info, 'wav'))
  await note(page).click()
  const button = page.getByRole('button', { name: 'Справка · Уверенность' })
  await button.press('Space')
  await expect(button).toHaveAccessibleDescription(/Пунктир/)
  await expect(page.locator('output.clock')).toHaveText('00:00:00')
  await expect(page.getByRole('button', { name: 'Воспроизвести', exact: true })).toBeVisible()
  await button.press('Escape')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Анализ', exact: true }).click()
  const retry = page.getByRole('dialog', { name: 'Повторный анализ' })
  await retry.getByRole('button', { name: 'Справка · Порог уверенности' }).click()
  const threshold = retry.getByRole('slider', { name: 'Порог уверенности' })
  await expect(threshold).toBeDisabled()
  const toggle = retry.getByRole('combobox', { name: 'Настройка порога' })
  await toggle.selectOption('manual')
  await threshold.press('ArrowRight')
  await expect(threshold).toHaveValue('0.41')
  await expect(threshold).toHaveAttribute('aria-valuetext', '41 %')
  await toggle.selectOption('auto')
  await expect(threshold).toBeDisabled()
  await toggle.selectOption('manual')
  await expect(threshold).toHaveValue('0.41')
  await expect(threshold).toHaveAccessibleDescription(/лишние ноты/)
  await toggle.press('Escape')
  await expect(threshold).toHaveAccessibleDescription('')
  await page.keyboard.press('Escape')
  await expect(retry).toBeHidden()
  await expect(note(page)).toContainText('A4')
})
