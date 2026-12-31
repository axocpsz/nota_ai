import { test, expect } from '@playwright/test'

test('the cassette opens files, navigation follows icons and project loading clears', async ({
  page,
}) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const cards = page.locator('.music-card')
  await expect(cards).toHaveCount(3)
  await button('Импортировать запись').hover()
  const [dialog] = await Promise.all([
    page.waitForEvent('filechooser'),
    button('Импортировать запись').click(),
  ])
  await dialog.setFiles([])
  await button('Новый проект').click()
  await button('Гитарный гриф').hover()
  await expect(page.locator('.workspace-bar .nav-lens')).toBeVisible()
  await button('Падающие ноты').hover()
  await button('К проектам').click()
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('.project-loader .atom')) {
        observer.disconnect()
        document.documentElement.dataset.observedAtom = 'true'
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
  })
  await page.locator('.recent-row button').first().click()
  await expect(page.locator('html')).toHaveAttribute('data-observed-atom', 'true')
  await expect(page.locator('.project-loader')).toHaveCount(0)
  await expect(button('Гитарный гриф')).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('К проектам').click()
  expect(await cards.first().evaluate((el) => el.getAnimations().length)).toBe(0)
})
