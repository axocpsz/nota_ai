import { test, expect } from '@playwright/test'

test('the LED folder opens files, navigation follows icons and project loading clears', async ({
  page,
}) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const cards = page.locator('.music-card')
  await expect(page.locator('.folder-cover .meter-led')).toHaveCount(7)
  await expect(cards).toHaveCount(3)
  await expect(cards.first()).toHaveCSS('animation-iteration-count', 'infinite')
  await expect(page.locator('main > footer')).toHaveCount(0)
  await button('Импортировать запись').hover()
  const [dialog] = await Promise.all([
    page.waitForEvent('filechooser'),
    button('Импортировать запись').click(),
  ])
  await dialog.setFiles([])
  await button('Новый проект').click()
  await expect(page.locator('.workspace > footer')).toHaveCount(0)
  await button('Гитарный гриф').hover()
  await expect(page.locator('.workspace-bar .nav-lens .led-cluster')).toBeVisible()
  await button('Падающие ноты').hover()
  for (const name of ['atom', 'loader-wave', 'loader-dial']) {
    await button('К проектам').click()
    await page.evaluate((css) => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('.project-loader .' + css)) {
          observer.disconnect()
          document.documentElement.dataset.observedMotion = css
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }, name)
    await page.locator('.recent-row button').first().click()
    await expect(page.locator('html')).toHaveAttribute('data-observed-motion', name)
    await expect(page.locator('.project-loader')).toHaveCount(0)
    await expect(button('Гитарный гриф')).toBeVisible()
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('К проектам').click()
  expect(await cards.first().evaluate((el) => el.getAnimations().length)).toBe(0)
})

test('the compact home keeps saved projects accessible at high display scaling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 731, height: 411 })
  await page.goto('/')
  for (let i = 1; i <= 5; i++) {
    await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
    await page.getByRole('button', { name: 'К проектам', exact: true }).click()
    await expect(page.locator('.recent-row')).toHaveCount(i)
  }
  const rows = page.locator('.recent-row')
  await expect(rows.nth(2)).toBeInViewport({ ratio: 1 })
  await rows.last().scrollIntoViewIfNeeded()
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.recent header')).toBeInViewport({ ratio: 1 })
})
