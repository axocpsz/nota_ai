// Runs in the packaged WebView. Use one generated test frequency and the real import pipeline.
export async function assertTranscription(page) {
  await page.getByRole('button', { name: 'Открыть файл', exact: true }).evaluate((target) => {
    const rate = 44100
    const frames = rate * 1.5
    const buffer = new ArrayBuffer(44 + 2 * frames)
    const view = new DataView(buffer)
    function label(i, text) {
      new Uint8Array(buffer, i, text.length).set(new TextEncoder().encode(text))
    }
    label(0, 'RIFF')
    view.setUint32(4, buffer.byteLength - 8, true)
    label(8, 'WAVEfmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, rate, true)
    view.setUint32(28, rate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    label(36, 'data')
    view.setUint32(40, frames * 2, true)
    for (let i = 0; i < frames; i++)
      view.setInt16(44 + 2 * i, 4095 * Math.sin((i * 2 * Math.PI * 440) / rate), true)
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([buffer], 'Tone.wav', { type: 'audio/wav' }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  })
  const dialog = page.getByRole('dialog', { name: 'Импорт аудио' })
  const help = dialog.getByRole('button', { name: 'Справка · Порог уверенности' })
  await help.press('Enter')
  await dialog.getByText(/лишние ноты/).waitFor()
  await help.press('Escape')
  await dialog.getByText(/лишние ноты/).waitFor({ state: 'hidden' })
  await dialog.getByRole('combobox', { name: 'Режим', exact: true }).selectOption('piano')
  await dialog.getByRole('button', { name: 'Распознать ноты' }).click()
  console.log('Opened and dismissed local help without closing the import dialog.')
  await page
    .locator('.nt-block[data-note]')
    .filter({ hasText: 'A4' })
    .first()
    .waitFor({ timeout: 50000 })
  console.log('Basic Pitch transcribed a 440 Hz WAV to A4.')
}
