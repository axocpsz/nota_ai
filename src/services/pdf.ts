import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import { PDFDocument, PageSizes } from 'pdf-lib'

// OSMD performs pagination while the host is attached and has a measurable width.
export async function makePdf(xml: string, title: string) {
  const host = document.createElement('div')
  host.style.cssText =
    'position:fixed;left:-4000px;top:0;width:1700px;background:white;color:black;pointer-events:none'
  document.body.append(host)
  try {
    const score = new OpenSheetMusicDisplay(host, {
      backend: 'canvas',
      autoResize: false,
      pageFormat: 'A4 P',
      disableCursor: true,
      pageBackgroundColor: '#ffffff',
    })
    await score.load(xml)
    score.Zoom = 2
    score.render()
    const pages = host.querySelectorAll('canvas')
    if (!pages.length) throw new Error('Для этой партитуры не удалось подготовить страницы')
    const doc = await PDFDocument.create()
    doc.setTitle(title)
    doc.setCreator('Nota')
    for (const canvas of pages) {
      const png = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Ошибка печати страницы'))),
          'image/png',
        ),
      )
      const image = await doc.embedPng(await png.arrayBuffer())
      const page = doc.addPage(PageSizes.A4)
      const { width, height } = image.scaleToFit(page.getWidth() - 28, page.getHeight() - 28)
      page.drawImage(image, { x: 14, y: page.getHeight() - 14 - height, width, height })
      canvas.width = 0
    }
    return new Blob([new Uint8Array(await doc.save())], { type: 'application/pdf' })
  } finally {
    host.remove()
  }
}
