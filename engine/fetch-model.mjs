// Download during development/build only. The installed app stays offline.
import { createHash } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'

const source =
  'https://raw.githubusercontent.com/spotify/basic-pitch/fa5997af0a8210982619003269994a1be25eddf3/basic_pitch/saved_models/icassp_2022/nmp.onnx'
const checksum = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'
const target = new URL('./models/nmp.onnx', import.meta.url)
function verified(bytes) {
  return bytes?.length === 230444 && createHash('sha256').update(bytes).digest('hex') === checksum
}

if (!verified(await readFile(target).catch(() => undefined))) {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) http.setGlobalProxyFromEnv?.()
  const response = await fetch(source, { signal: AbortSignal.timeout(60000) })
  if (!response.ok) throw new Error(`Basic Pitch HTTP ${response.status} — ${source}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!verified(bytes)) throw new Error('Basic Pitch — не совпадает размер или SHA-256')
  const temporary = new URL(`./models/.${process.pid}.part`, import.meta.url)
  try {
    await writeFile(temporary, bytes, { flag: 'wx' })
    await rename(temporary, target)
    console.log('Basic Pitch ONNX — проверены 230444 байта и SHA-256')
  } finally {
    await rm(temporary, { force: true })
  }
}
