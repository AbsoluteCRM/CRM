/**
 * Renders a board (`*.dc.html`) in an ordinary browser tab. serve.mjs sends
 * it as the `support.js` that boards load; the Design canvas has its own.
 *
 * Supports what the boards use: `{{ path }}` holes, `<sc-if>`, `<sc-for>`,
 * `<dc-import>`, `onClick`/`onChange`/`onSubmit`, and a `Component` class with
 * props, state and React's mount and unmount methods. Values in the query
 * string become props, for example `?theme=lake`.
 */
;(() => {
  const TABLE_TAGS = /<(\/?)(table|thead|tbody|tfoot|tr|th|td)\b/g
  const HOLE = /\{\{\s*([^}]*?)\s*\}\}/g
  const ONLY_HOLE = /^\s*\{\{\s*([^}]*?)\s*\}\}\s*$/
  const parser = new DOMParser()
  const boards = new Map()

  class DCLogic {
    constructor(props) {
      this.props = props
      this.state = {}
    }
    setState(change) {
      const next =
        typeof change === 'function' ? change(this.state, this.props) : change
      this.state = { ...this.state, ...next }
      draw()
    }
    forceUpdate() {
      draw()
    }
    renderVals() {
      return {}
    }
  }

  /** Loads a board and, first, every board it imports. */
  function load(url) {
    if (!boards.has(url)) boards.set(url, read(url))
    return boards.get(url)
  }

  async function read(url) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`No board at ${url}`)
    // The HTML parser moves unknown tags out of tables, so rename table tags
    // until they are drawn.
    const html = (await response.text()).replaceAll(TABLE_TAGS, '<$1x-$2')
    const doc = parser.parseFromString(html, 'text/html')
    const template = doc.querySelector('x-dc')
    const helmet = template.querySelector('helmet')
    helmet?.remove()
    const code = doc.querySelector('script[data-dc-script]').textContent
    const Component = new Function('DCLogic', `${code}\nreturn Component`)(
      DCLogic,
    )
    const imports = {}
    for (const tag of template.querySelectorAll('dc-import')) {
      const name = tag.getAttribute('name')
      imports[name] = await load(new URL(`${name}.dc.html`, url).href)
    }
    return { template, helmet, Component, imports }
  }

  function look(path, scope) {
    if (path === 'true') return true
    if (path === 'false') return false
    return path.split('.').reduce((value, key) => value?.[key], scope)
  }

  function fill(text, scope) {
    const only = ONLY_HOLE.exec(text)
    if (only) return look(only[1], scope)
    return text.replaceAll(HOLE, (_, path) => look(path, scope) ?? '')
  }

  const instances = new Map()
  let seen

  function drawBoard(board, props, key) {
    let instance = instances.get(key)
    if (!instance) {
      instance = new board.Component(props)
      instances.set(key, instance)
    }
    instance.props = props
    seen.add(key)
    const scope = instance.renderVals()
    return drawAll(board.template.childNodes, scope, board, key)
  }

  const drawAll = (nodes, scope, board, key) =>
    [...nodes].flatMap((node, i) => drawNode(node, scope, board, `${key}/${i}`))

  function drawNode(node, scope, board, key) {
    if (node.nodeType === Node.TEXT_NODE)
      return [document.createTextNode(fill(node.data, scope) ?? '')]
    if (node.nodeType !== Node.ELEMENT_NODE) return []
    const tag = node.localName
    if (tag === 'sc-if')
      return fill(node.getAttribute('value'), scope)
        ? drawAll(node.childNodes, scope, board, key)
        : []
    if (tag === 'sc-for') {
      const list = fill(node.getAttribute('list'), scope) ?? []
      const as = node.getAttribute('as')
      return list.flatMap((item, $index) =>
        drawAll(
          node.childNodes,
          { ...scope, [as]: item, $index },
          board,
          `${key}#${$index}`,
        ),
      )
    }
    if (tag === 'dc-import') {
      const props = {}
      for (const { name, value } of node.attributes) {
        const prop = name.replaceAll(/-(.)/g, (_, c) => c.toUpperCase())
        props[prop] = fill(value, scope)
      }
      const host = document.createElement('div')
      host.append(...drawBoard(board.imports[props.name], props, key))
      return [host]
    }
    const element = tag.startsWith('x-')
      ? document.createElement(tag.slice(2))
      : node.cloneNode(false)
    element.handlers = {}
    for (const { name, value: text } of node.attributes) {
      const value = fill(text, scope)
      if (name.startsWith('on')) {
        element.removeAttribute(name)
        const event = name === 'onchange' ? 'input' : name.slice(2)
        element.handlers[event] = value
      } else if (/^(aria|data)-/.test(name) && value !== undefined) {
        element.setAttribute(name, value)
      } else if (value === false || value === undefined || value === null) {
        element.removeAttribute(name)
      } else {
        element.setAttribute(name, value === true ? '' : value)
      }
    }
    element.append(...drawAll(node.childNodes, scope, board, key))
    if (tag === 'select') element.value = element.getAttribute('value')
    return [element]
  }

  /** Changes `old` into `next` in place, so focus and transitions survive. */
  function morph(old, next) {
    if (old.nodeName !== next.nodeName) {
      old.replaceWith(next)
      listen(next)
      return
    }
    if (old.nodeType === Node.TEXT_NODE) {
      if (old.data !== next.data) old.data = next.data
      return
    }
    for (const { name } of [...old.attributes])
      if (!next.hasAttribute(name)) old.removeAttribute(name)
    for (const { name, value } of next.attributes)
      if (old.getAttribute(name) !== value) old.setAttribute(name, value)
    if (old.localName === 'input' && old.value !== next.value)
      old.value = next.value
    old.handlers = next.handlers
    listen(old, false)
    const value = next.localName === 'select' && next.value
    morphAll(old, [...next.childNodes])
    if (value !== false) old.value = value
  }

  function morphAll(parent, next) {
    const old = [...parent.childNodes]
    for (const [i, node] of next.entries()) {
      if (old[i]) morph(old[i], node)
      else {
        parent.append(node)
        listen(node)
      }
    }
    for (const node of old.slice(next.length)) node.remove()
  }

  function listen(node, deep = true) {
    node.listening ??= new Set()
    for (const event of Object.keys(node.handlers ?? {})) {
      if (node.listening.has(event)) continue
      node.listening.add(event)
      node.addEventListener(event, (e) => node.handlers[event]?.(e))
    }
    if (deep) for (const child of node.childNodes) listen(child)
  }

  let page
  let root
  let mounted = new Set()

  function draw() {
    if (!root) return
    seen = new Set()
    const props = Object.fromEntries(new URLSearchParams(location.search))
    morphAll(root, drawBoard(page, props, ''))
    const now = seen
    const before = mounted
    mounted = now
    for (const key of before) {
      if (now.has(key)) continue
      instances.get(key).componentWillUnmount?.()
      instances.delete(key)
    }
    for (const key of now)
      if (!before.has(key)) instances.get(key).componentDidMount?.()
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const source = document.querySelector('x-dc')
    source.hidden = true
    page = await load(location.origin + location.pathname)
    document.head.append(...(page.helmet?.childNodes ?? []))
    root = document.createElement('div')
    source.replaceWith(root)
    draw()
    document.documentElement.dataset.ready = ''
  })
})()
