import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

// Use system Chromium with AAC support when available. Run against Vite's
// production preview by setting NOTA_TEST_URL to its local origin.
const baseURL = process.env.NOTA_TEST_URL ?? 'http://localhost:5173'
const executablePath =
  process.env.CHROMIUM_PATH ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)

export default defineConfig({
  testDir: './tests/browser',
  outputDir: './tests/browser/.cache/results',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  use: {
    baseURL,
    browserName: 'chromium',
    launchOptions: { executablePath },
    viewport: { width: 1440, height: 900 },
    locale: 'ru-RU',
    acceptDownloads: true,
    screenshot: 'only-on-failure',
  },
  webServer: process.env.NOTA_TEST_URL
    ? undefined
    : {
        command: 'npm run dev',
        url: baseURL,
        reuseExistingServer: true,
        timeout: 90_000,
      },
})
