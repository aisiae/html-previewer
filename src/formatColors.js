const INLINE_FORMATTING = ':is(span, font, a, b, strong, i, em, u, s, del, ins, mark, small, big, sub, sup, code, kbd, samp, q, abbr, cite, label, time, var, bdi, bdo):is([style], font[color])'

const COLOR_PROPERTIES = {
  text: ['color', '-webkit-text-fill-color'],
  highlight: ['background-color'],
}

function hasColor(element, properties, clearFontColor) {
  return element.matches(INLINE_FORMATTING) &&
    (properties.some((property) => element.style.getPropertyValue(property)) ||
      (clearFontColor && element.matches('font[color]')))
}

function stripColor(element, properties, clearFontColor) {
  properties.forEach((property) => element.style.removeProperty(property))
  if (!element.style.length) element.removeAttribute('style')
  if (clearFontColor && element.matches('font[color]')) element.removeAttribute('color')
}

function findTextBoundary(element, offset) {
  const walker = element.ownerDocument.createTreeWalker(element, 4)
  while (walker.nextNode()) {
    const text = walker.currentNode
    if (offset <= text.length) return [text, offset]
    offset -= text.length
  }
  return [element, element.childNodes.length]
}

function clonePart(element, start, end, length) {
  const range = element.ownerDocument.createRange()
  range.setStart(...(start === 0 ? [element, 0] : findTextBoundary(element, start)))
  range.setEnd(...(end === length ? [element, element.childNodes.length] : findTextBoundary(element, end)))
  const part = element.cloneNode(false)
  part.append(range.cloneContents())
  return part
}

export function prepareColorRemoval(selection, kind) {
  const documentNode = selection.startContainer.ownerDocument
  const properties = COLOR_PROPERTIES[kind]
  const clearFontColor = kind === 'text'
  const range = selection.cloneRange()

  // Include colored wrappers at either edge so a partial selection can split them.
  for (const atStart of [true, false]) {
    const boundary = atStart ? selection.startContainer : selection.endContainer
    const first = boundary.nodeType === 1 ? boundary : boundary.parentElement
    for (let element = first; element && element !== documentNode.body; element = element.parentElement) {
      if (!hasColor(element, properties, clearFontColor)) continue
      if (atStart) range.setStartBefore(element)
      else range.setEndAfter(element)
    }
  }

  const prefix = range.cloneRange()
  prefix.setEnd(selection.startContainer, selection.startOffset)
  const start = prefix.toString().length
  const end = start + selection.toString().length
  if (start === end) return null
  const fragment = range.cloneContents()
  const candidates = [...fragment.querySelectorAll(INLINE_FORMATTING)]
    .filter((element) => hasColor(element, properties, clearFontColor))

  let changed = false
  // Start with nested wrappers. Splitting a wrapper preserves its text offsets.
  for (const element of candidates.reverse()) {
    const before = documentNode.createRange()
    before.selectNodeContents(fragment)
    before.setEndBefore(element)
    const offset = before.toString().length
    const length = element.textContent.length
    const localStart = Math.max(0, start - offset)
    const localEnd = Math.min(length, end - offset)
    if (localStart >= localEnd) continue
    changed = true
    if (localStart === 0 && localEnd === length) {
      stripColor(element, properties, clearFontColor)
      continue
    }

    const selected = clonePart(element, localStart, localEnd, length)
    stripColor(selected, properties, clearFontColor)
    const parts = []
    if (localStart > 0) parts.push(clonePart(element, 0, localStart, length))
    parts.push(selected)
    if (localEnd < length) parts.push(clonePart(element, localEnd, length, length))
    // A split wrapper retains one copy of its original anchor ID.
    parts.slice(1).forEach((part) => part.removeAttribute('id'))
    element.replaceWith(...parts)
  }

  if (!changed) return null
  const container = documentNode.createElement('div')
  container.append(fragment)
  return { range, html: container.innerHTML }
}
