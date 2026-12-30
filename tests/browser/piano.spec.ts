import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { newProject, note } from '../../src/core/model'
import { pack, unpack } from '../../src/services/projects'

async function openPiano(page: Page) {
  const project = newProject('Проверка двух станов')
  const track = project.tracks[0]
  Object.assign(track, { program: 0, name: 'Фортепиано' })
  const cluster = (pitches: number[], start: number) => {
    for (const [i, pitch] of pitches.entries()) {
      track.notes.push(
        note(
          { pitch, start: start + i * 0.002, end: start + 0.25, velocity: 85, confidence: null },
          track.id,
        ),
      )
    }
  }
  cluster([36, 43, 48, 59, 60, 61, 62, 64, 67], 0.22)
  cluster([60, 64, 65], 0.3)
  cluster([60, 62, 63, 64, 65], 0.38)
  cluster([48, 60, 64, 67], 1)
  await page.goto('/')
  const buffer = Buffer.from(await pack(project, new Map()).arrayBuffer())
  const [dialog] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Открыть файл', exact: true }).click(),
  ])
  await dialog.setFiles({ name: 'Grand.nota', mimeType: 'application/octet-stream', buffer })
  await page.getByRole('button', { name: 'Ноты', exact: true }).click()
  await expect(page.locator('.nt-clef [data-sign]')).toHaveCount(2)
  await page.evaluate(() => document.fonts.ready)
  return track
}

test('separates seconds, unisons and rapid attacks on two piano staves', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const track = await openPiano(page)
  const heads = page.locator('.nt-score-note > rect')
  await expect(heads).toHaveCount(track.notes.length)
  const pairs = await heads.evaluateAll((nodes) => {
    const rects = nodes.map((n) => n.getBoundingClientRect())
    return rects.flatMap((a, i) =>
      rects
        .slice(i + 1)
        .filter(
          (b) =>
            a.left < b.right - 0.1 &&
            a.right > b.left + 0.1 &&
            a.top < b.bottom - 0.1 &&
            a.bottom > b.top + 0.1,
        )
        .map((b) => [a.x, a.y, b.x, b.y]),
    )
  })
  expect(pairs).toEqual([])
  await expect(page.locator('[data-staff=bass] .nt-score-note')).toHaveCount(5)
  await expect(page.locator('[data-staff=treble] .nt-score-note')).toHaveCount(16)
  await page.getByRole('combobox', { name: 'Ключи', exact: true }).selectOption('bass')
  await expect(page.locator('.nt-clef [data-sign=G]')).toHaveCount(0)
  await expect(page.locator('[data-staff=bass] .nt-score-note')).toHaveCount(21)
  await page.locator('.nt-clef [data-sign=F]').click()
  await expect(page.locator('.nt-clef [data-sign]')).toHaveCount(2)
})

test('moves a note between staves without transposing and saves its meter and staff', async ({
  page,
}) => {
  const track = await openPiano(page)
  const first = track.notes[0]
  const bass = page.locator('[data-staff=bass] [data-note="' + first.id + '"] > rect')
  const treble = page.locator('[data-staff=treble] [data-note="' + first.id + '"] > rect')
  await bass.click()
  await page.getByRole('combobox', { name: 'Стан ноты', exact: true }).selectOption('1')
  await expect(treble).toBeVisible()
  await page.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(bass).toBeVisible()
  await page.getByRole('button', { name: 'Повторить', exact: true }).click()
  await expect(treble).toBeVisible()
  await page.getByRole('combobox', { name: 'Размер', exact: true }).selectOption('12/8')
  await page.getByRole('combobox', { name: 'Разделение', exact: true }).selectOption('65')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Сохранить проект', exact: true }).click(),
  ])
  const { project } = await unpack(new Blob([new Uint8Array(await readFile(await file.path()))]))
  expect(project).toMatchObject({ meter: 12, beatType: 8 })
  expect(project.tracks[0].splitPitch).toBe(65)
  expect(project.tracks[0].notes.find((n) => n.id === first.id)).toMatchObject({
    staff: 1,
    pitch: first.pitch,
    start: first.start,
    end: first.end,
  })
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const format = page.getByRole('combobox', { name: 'Формат', exact: true })
  const simplify = page.getByRole('checkbox', { name: 'Упростить ритм для печати' })
  await format.selectOption('pdf')
  await expect(simplify).toBeChecked()
  await format.selectOption('musicxml')
  await expect(simplify).not.toBeChecked()
})

test('keeps both clefs in view after resizing to 1280 × 720 at 175%', async ({ page }) => {
  const track = await openPiano(page)
  await page.setViewportSize({ width: 731, height: 411 })
  const pane = page.locator('.nt-scroll')
  await expect
    .poll(() =>
      pane.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return [...el.querySelectorAll<SVGGElement>('.nt-clef [data-sign]')].every((g) => {
          const y = g.getScreenCTM()!.f
          return y - 30 >= box.top + 31 && y + 30 <= box.bottom
        })
      }),
    )
    .toBe(true)
  const head = page.locator('[data-note="' + track.notes[0].id + '"] > rect')
  await expect(head).toBeInViewport()
  const b = await head.boundingBox()
  if (!b) throw new Error('Missing bass note')
  const x = b.x + b.width / 2
  const y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - (b.height * 13) / 12, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await head.boundingBox())?.y).toBeLessThan(b.y - 5)
})

test('piano practice follows the score, seeks, filters and expands', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await openPiano(page)
  const toggle = page.getByRole('button', { name: 'Падающие ноты', exact: true })
  await toggle.click()
  const keyboard = page.locator('.pr-keys')
  await expect(keyboard.locator('button')).toHaveCount(88)
  await expect(page.locator('.pr-block[data-hand="left"]').first()).toBeVisible()
  await page.locator('.pr-block[data-hand="left"] rect').first().click({ force: true })
  await expect(keyboard.locator('[data-hand]').first()).toBeVisible()
  await page.getByRole('button', { name: 'Левая', exact: true }).click()
  await expect(page.locator('.pr-block[data-hand="left"]')).toHaveCount(0)
  await expect(page.locator('.pr-block[data-hand="right"]').first()).toBeVisible()
  await page.getByRole('button', { name: 'Левая', exact: true }).click()
  await page.getByTitle('Развернуть режим разучивания').click()
  await expect(page.locator('.editor-host')).toBeHidden()
  await page.getByLabel('Диапазон клавиатуры').selectOption('midi')
  await expect(keyboard.locator('button')).toHaveCount(128)
  await page.getByTitle('Свернуть режим разучивания').click()
  await expect(page.locator('.nt-clef [data-sign]')).toHaveCount(2)
  await toggle.click()
  await expect(keyboard).toHaveCount(0)
})
