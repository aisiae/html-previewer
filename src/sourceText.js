const markup = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\/?[a-z][\w:-]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi
const rawElements = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext'])
const normalize = (text) => text.replace(/\r\n?/g, '\n')

export function changedRange(before, after) {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let end = before.length
  let afterEnd = after.length
  while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) {
    end -= 1
    afterEnd -= 1
  }
  return { start, end, replacement: after.slice(start, afterEnd) }
}

export function editSource(source, textareaValue) {
  if (!source.includes('\r')) return textareaValue
  const { start, end, replacement } = changedRange(normalize(source), textareaValue)
  const crlf = [...source.matchAll(/\r\n/g)].map(({ index }, count) => index - count)
  const offset = (index) => index + crlf.filter((position) => position < index).length
  const lineEnding = source.match(/\r\n|\r|\n/)?.[0] ?? '\n'
  return source.slice(0, offset(start)) + replacement.replace(/\n/g, lineEnding) + source.slice(offset(end))
}

const decode = (text, documentNode) => {
  if (!text.includes('&')) return normalize(text)
  const textarea = documentNode.createElement('textarea')
  textarea.innerHTML = text
  return normalize(textarea.value)
}

// Match source text spans and rendered text nodes by decoded value and occurrence.
// Ambiguous markup (including raw-text elements) falls back to a full render.
function textSpans(html, documentNode) {
  const spans = []
  let start = 0
  let raw = ''
  const append = (end) => {
    if (!raw && end > start) spans.push({ start, end, value: decode(html.slice(start, end), documentNode) })
  }
  for (const match of html.matchAll(markup)) {
    const tag = /^<(\/?)([\w:-]+)/.exec(match[0])
    const name = tag?.[2].toLowerCase()
    if (raw && !(tag?.[1] && name === raw)) continue
    append(match.index)
    start = match.index + match[0].length
    if (raw) raw = ''
    else if (tag && !tag[1] && rawElements.has(name)) raw = name
  }
  append(html.length)
  return spans
}

function matchingNodes(documentNode, value, changedNode) {
  const nodes = []
  const walker = documentNode.createTreeWalker(documentNode.body, 4)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (rawElements.has(node.parentElement.localName)) continue
    if (node === changedNode || node.data === value) nodes.push(node)
  }
  return nodes
}

export function patchPreviewText(previous, source, documentNode) {
  if (!documentNode?.body) return false
  if (previous === source) return true
  const { start, end, replacement } = changedRange(previous, source)
  if (replacement.includes('<')) return false
  const spans = textSpans(previous, documentNode)
  const span = spans.find((item) => item.start <= start && item.end >= end)
  if (!span || span.value.includes('data:') || replacement.includes('data:')) return false
  const sameText = spans.filter((item) => item.value === span.value)
  const nodes = matchingNodes(documentNode, span.value)
  if (nodes.length !== sameText.length) return false

  const raw = previous.slice(span.start, start) + replacement + previous.slice(end, span.end)
  // An empty span will be absent after an HTML parse. Refresh that case.
  if (!raw) return false
  nodes[sameText.indexOf(span)].data = decode(raw, documentNode)
  return true
}

export function patchSourceText(source, mutation, documentNode) {
  const node = mutation.target
  const before = mutation.oldValue
  if (!before || !documentNode.body?.contains(node) || node.data.includes('blob:')) return null
  const spans = textSpans(source, documentNode).filter((span) => span.value === before)
  const nodes = matchingNodes(documentNode, before, node)
  if (nodes.length !== spans.length) return null
  const span = spans[nodes.indexOf(node)]
  if (!span) return null

  const { start, end, replacement } = changedRange(before, node.data)
  const original = source.slice(span.start, span.end)
  // Resolve entity and CRLF boundaries while preserving unchanged source spelling.
  const boundaries = [0]
  let cursor = 0
  for (const piece of original.matchAll(/&(?:#[xX][\da-fA-F]+;?|#\d+;?|[a-zA-Z][\da-zA-Z]*;?)|\r\n|[\s\S]/g)) {
    const decoded = decode(piece[0], documentNode)
    cursor += piece[0].length
    for (let index = 1; index < decoded.length; index += 1) boundaries.push(undefined)
    boundaries.push(cursor)
  }
  const from = boundaries[start]
  const to = boundaries[end]
  if (boundaries.length !== before.length + 1 || from === undefined || to === undefined) return null
  const escaped = replacement.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return source.slice(0, span.start + from) + escaped + source.slice(span.start + to)
}
