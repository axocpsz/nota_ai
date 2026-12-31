// Bundle local notices for runtime npm packages, including transitive dependencies.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
const { packages } = JSON.parse(await readFile('package-lock.json', 'utf8'))
const entries = [await readFile('assets/instruments/CREDITS.md', 'utf8')]
for (const [dir, meta] of Object.entries(packages)) {
  if (!dir || meta.dev) continue
  const name = dir.split('node_modules/').pop()
  const texts = []
  for (const file of await readdir(dir)) {
    if (/^(license|licence|notice|copying)([.-]|$)/i.test(file))
      texts.push(await readFile(path.join(dir, file), 'utf8'))
  }
  if (name === 'opensheetmusicdisplay')
    texts.push(await readFile(dir + '/build/opensheetmusicdisplay.min.js.LICENSE.txt', 'utf8'))
  if (name === 'isarray')
    texts.push((await readFile(dir + '/README.md', 'utf8')).split(/## License/i).at(-1))
  entries.push([name + ' ' + meta.version + ' · ' + meta.license, ...texts].join('\n\n'))
}
await mkdir('assets/legal', { recursive: true })
await writeFile('assets/legal/notices.txt', entries.join('\n\n——————————————————\n\n'))
