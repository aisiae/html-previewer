const dataUriPattern = /data:([a-z]+\/[a-z0-9.+-]+);base64,(\s*(?!data:)[A-Za-z0-9+/=]+(?:\s+(?!data:)[A-Za-z0-9+/=]+)*)/gi
const tokenPattern = /data:([a-z]+\/[a-z0-9.+-]+);base64,\{\{(IMG_\d+)\}\}/gi
const placeholder = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="100%" height="100%" fill="#d1d5db"/></svg>'

const matches = (html, pattern) => html.matchAll(pattern)
const uriCount = (html) => {
  let count = 0
  for (const match of matches(html, dataUriPattern)) count += Number(Boolean(match[2].trim()))
  return count
}

// Equality is also checked within each bucket, so hash collisions cannot swap assets.
const hash = (value) => {
  let result = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    result = Math.imul(result ^ value.charCodeAt(i), 16777619)
  }
  return result >>> 0
}

export const byteLength = (value) => new Blob([value]).size
export const formatBytes = (size) => size >= 1e6 ? `${(size / 1e6).toFixed(2)}MB` : `${(size / 1e3).toFixed(size < 10000 ? 2 : 0)}KB`

export function createEmbeddedData() {
  const originals = new Map()
  const assetsByHash = new Map()
  const tokenInfo = new Map()
  const byPreviewUrl = new Map()
  const byMissingToken = new Map()
  const objectUrls = new Set()
  let nextId = 1
  let initialCount = 0

  const makeUrl = (blob) => {
    const url = URL.createObjectURL(blob)
    objectUrls.add(url)
    return url
  }
  const lookup = (token, id) => tokenInfo.get(id)?.token === token ? tokenInfo.get(id) : undefined

  const fold = (html, { baseline = false } = {}) => {
    // Reserve IDs already typed by the author, including ones with missing data.
    for (const [, , id] of matches(html, tokenPattern)) {
      const number = Number(id.slice(4))
      if (Number.isSafeInteger(number) && number < Number.MAX_SAFE_INTEGER) nextId = Math.max(nextId, number + 1)
    }
    let count = 0
    const folded = html.replace(dataUriPattern, (match, type, payload, offset) => {
      const prefix = match.slice(0, match.length - payload.length)
      // Whitespace terminates an unquoted HTML attribute.
      const unquoted = /=\s*$/.test(html.slice(Math.max(0, offset - 64), offset))
      const originalPayload = (unquoted ? payload.split(/\s/, 1)[0] : payload).trimEnd()
      const normalized = originalPayload.replace(/\s/g, '')
      if (!normalized) return match
      count += 1
      const original = prefix + originalPayload
      const mime = type.toLowerCase()
      const key = hash(`${mime},${normalized}`)
      const bucket = assetsByHash.get(key) ?? []
      if (!assetsByHash.has(key)) assetsByHash.set(key, bucket)
      let asset = bucket.find((candidate) => candidate.mime === mime && candidate.payload === normalized)
      if (!asset) {
        asset = { mime, payload: normalized, spellings: new Map(), url: null }
        bucket.push(asset)
      }
      let token = asset.spellings.get(original)
      if (!token) {
        const id = `IMG_${String(nextId++).padStart(2, '0')}`
        token = `${prefix}{{${id}}}`
        originals.set(id, original)
        asset.spellings.set(original, token)
        const padding = normalized.endsWith('==') ? 2 : Number(normalized.endsWith('='))
        tokenInfo.set(id, {
          token, id, asset,
          size: Math.floor((normalized.length - padding) * 3 / 4),
          savedBytes: byteLength(original) - token.length,
        })
      }
      return token + payload.slice(originalPayload.length)
    })
    if (baseline) initialCount = count
    return folded
  }

  const preview = (html) => html.replace(tokenPattern, (token, type, id) => {
    const entry = lookup(token, id)
    if (entry) {
      const { asset } = entry
      if (!asset.url) {
        try {
          const bytes = Uint8Array.fromBase64
            ? Uint8Array.fromBase64(asset.payload)
            : Uint8Array.from(atob(asset.payload), (char) => char.charCodeAt(0))
          asset.url = makeUrl(new Blob([bytes], { type: asset.mime }))
        } catch {
          asset.url = makeUrl(new Blob([placeholder], { type: 'image/svg+xml' }))
        }
      }
      // A fragment distinguishes byte-equivalent URIs with different original spellings.
      const url = asset.spellings.size > 1 ? `${asset.url}#${entry.id}` : asset.url
      byPreviewUrl.set(url, token)
      return url
    }
    if (!byMissingToken.has(token)) {
      const url = makeUrl(new Blob([placeholder], { type: 'image/svg+xml' }))
      byMissingToken.set(token, url)
      byPreviewUrl.set(url, token)
    }
    return byMissingToken.get(token)
  })

  return {
    fold,
    preview,
    fromPreview(html) {
      return html.replace(/blob:[^\s"'<>),;]+/g, (url) => byPreviewUrl.get(url) ?? url)
    },
    summary(html) {
      let savedBytes = 0
      let foldedCount = 0
      let missing = 0
      const items = new Map()
      for (const [token, , id] of matches(html, tokenPattern)) {
        const entry = lookup(token, id)
        if (entry) {
          foldedCount += 1
          savedBytes += entry.savedBytes
          items.set(id, entry)
        } else {
          missing += 1
        }
      }
      const foldedBytes = byteLength(html)
      return { foldedCount, missing, foldedBytes, originalBytes: foldedBytes + savedBytes, items: [...items.values()] }
    },
    restore(html) {
      const missing = new Set()
      let restored = 0
      const result = html.replace(tokenPattern, (token, type, id) => {
        if (!lookup(token, id)) {
          missing.add(id)
          return token
        }
        restored += 1
        return originals.get(id)
      })
      const rawCount = uriCount(html)
      const actualCount = uriCount(result)
      return { html: result, missing, actualCount, initialCount, expectedCount: rawCount + restored }
    },
    dispose() {
      for (const url of objectUrls) URL.revokeObjectURL(url)
      objectUrls.clear()
    },
  }
}
