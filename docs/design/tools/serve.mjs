/**
 * Serves the boards on this machine, with a list of them at `/`.
 *
 *   node docs/design/tools/serve.mjs [port]
 */
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const boards = fileURLToPath(new URL('../boards', import.meta.url))
const runtime = fileURLToPath(new URL('runtime.mjs', import.meta.url))
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

export const readCanvas = async () =>
  JSON.parse(await readFile(path.join(boards, 'canvas.json'), 'utf8'))

async function index() {
  const { boards: entries, order, pages } = await readCanvas()
  const lists = pages.map(({ id, name }) => {
    const items = order
      .filter((file) => entries[file].page === id)
      .map(
        (file) =>
          `<li><a href="/${file}">${file.replace('.dc.html', '')}</a> ${entries[file].title}</li>`,
      )
    return `<h2>${name}</h2><ul>${items.join('')}</ul>`
  })
  return `<!doctype html><title>Boards</title>${lists.join('')}`
}

/** Resolves to the server, listening on `port` (0 picks a free one). */
export function serve(port = 0) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    if (pathname === '/') {
      response.setHeader('Content-Type', TYPES['.html'])
      response.end(await index())
      return
    }
    const file =
      pathname === '/support.js'
        ? runtime
        : path.join(boards, path.normalize(pathname))
    const found = await stat(file).catch(() => null)
    if (!found?.isFile()) {
      response.statusCode = 404
      response.end('Not found')
      return
    }
    response.setHeader('Content-Type', TYPES[path.extname(file)] ?? '')
    createReadStream(file).pipe(response)
  })
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serve(Number(process.argv[2] ?? 0))
  console.log(`http://127.0.0.1:${server.address().port}`)
}
