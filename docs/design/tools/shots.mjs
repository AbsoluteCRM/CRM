/**
 * Renders boards to PNG at twice their size on the canvas, named after the
 * board: `RequestsOff` becomes `requests-off-mock.png`.
 *
 *   node docs/design/tools/shots.mjs <output folder> [name prefix...]
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { readCanvas, serve } from './serve.mjs'

const [out, ...prefixes] = process.argv.slice(2)
if (!out) throw new Error('Usage: shots.mjs <output folder> [name prefix...]')

const { boards } = await readCanvas()
const names = Object.keys(boards).filter(
  (file) =>
    prefixes.length === 0 || prefixes.some((prefix) => file.startsWith(prefix)),
)
const server = await serve()
const browser = await chromium.launch()
await mkdir(out, { recursive: true })
let failed = false
for (const file of names) {
  const { w: width, h: height } = boards[file]
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 2,
  })
  page.on('pageerror', (error) => {
    failed = true
    console.error(`${file}: ${error.message}`)
  })
  await page.goto(`http://127.0.0.1:${server.address().port}/${file}`)
  await page.waitForSelector('html[data-ready]')
  // Away from the side menu, which opens under the pointer.
  await page.mouse.move(width - 1, height - 1)
  await page.evaluate(() => document.fonts.ready)
  // Boards that move on by themselves settle within two seconds.
  await page.waitForTimeout(2000)
  const name = file
    .replace('.dc.html', '')
    .replaceAll(/(?<=[a-z])(?=[A-Z])/g, '-')
    .toLowerCase()
  await page.screenshot({ path: path.join(out, `${name}-mock.png`) })
  await page.close()
}
await browser.close()
server.close()
if (failed) process.exitCode = 1
