import { useEffect, useRef, useState } from 'react'
import { createEmbeddedData, formatBytes } from './embeddedData'
import { editSource, patchPreviewText, patchSourceText } from './sourceText'
import { prepareColorRemoval } from './formatColors'

const SAMPLE_HTML = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 48px 28px; font-family: Arial, sans-serif; color: #1f2937; background: #f8fafc; }
    .card { max-width: 760px; margin: 0 auto; padding: 40px; background: white; border: 1px solid #dbe3ee; border-radius: 18px; box-shadow: 0 12px 36px rgba(15, 23, 42, .08); }
    h1 { margin: 0 0 16px; color: #163c8c; font-size: 32px; }
    p { margin: 0 0 24px; font-size: 17px; line-height: 1.8; }
    .notice { padding: 18px 20px; border-left: 5px solid #2563eb; background: #eff6ff; line-height: 1.7; }
  </style>
</head>
<body>
  <main class="card">
    <h1>화면에서 바로 수정해 보세요</h1>
    <p>이 문장을 클릭하면 코드가 아니라 실제 보이는 화면에서 텍스트를 편집할 수 있습니다.</p>
    <div class="notice"><strong>사용 방법</strong><br>왼쪽에 HTML을 붙여넣고 ‘화면에 적용’을 누르세요. 편집을 마친 뒤 ‘HTML 복사’를 누르면 됩니다.</div>
  </main>
</body>
</html>`

const PREVIEW_FALLBACK_STYLE_ID = 'html-previewer-scriptless-fallback'
const HIDDEN_SECTION_SELECTOR = ':is(section, article)[hidden]:not([hidden="until-found"])'
const PREVIEW_EDITABLE_ATTR = 'data-html-previewer-editable'
const PREVIEW_ORIGINAL_CONTENTEDITABLE_ATTR = 'data-html-previewer-original-contenteditable'
const PREVIEW_HAD_CONTENTEDITABLE_ATTR = 'data-html-previewer-had-contenteditable'
const COLOR_SELECTION_ATTR = 'data-html-previewer-color-selection'
const PREVIEW_FALLBACK_CSS = `
  .reveal {
    opacity: 1 !important;
    transform: none !important;
    animation: none !important;
  }
`

const updatePreviewFallback = (style, showHiddenSections) => {
  style.textContent = PREVIEW_FALLBACK_CSS + (showHiddenSections
    ? `html body ${HIDDEN_SECTION_SELECTOR} { display: block !important; }`
    : '')
}

const markPreviewEditable = (element, isEditable) => {
  if (!element || element.hasAttribute(PREVIEW_EDITABLE_ATTR)) return
  element.setAttribute(PREVIEW_EDITABLE_ATTR, '')
  element.setAttribute(PREVIEW_HAD_CONTENTEDITABLE_ATTR, String(element.hasAttribute('contenteditable')))
  element.setAttribute(PREVIEW_ORIGINAL_CONTENTEDITABLE_ATTR, element.getAttribute('contenteditable') ?? '')
  element.setAttribute('contenteditable', String(isEditable))
}

const prepareInteractiveContent = (documentNode) => {
  documentNode.querySelectorAll('details').forEach((detailsNode) => {
    Array.from(detailsNode.children).forEach((child) => {
      markPreviewEditable(child, child.tagName !== 'SUMMARY')
    })
  })
}

const restoreInteractiveContent = (documentNode) => {
  documentNode.querySelectorAll(`[${PREVIEW_EDITABLE_ATTR}]`).forEach((element) => {
    const hadContentEditable = element.getAttribute(PREVIEW_HAD_CONTENTEDITABLE_ATTR) === 'true'
    if (hadContentEditable) {
      element.setAttribute('contenteditable', element.getAttribute(PREVIEW_ORIGINAL_CONTENTEDITABLE_ATTR) ?? '')
    } else {
      element.removeAttribute('contenteditable')
    }
    element.removeAttribute(PREVIEW_EDITABLE_ATTR)
    element.removeAttribute(PREVIEW_HAD_CONTENTEDITABLE_ATTR)
    element.removeAttribute(PREVIEW_ORIGINAL_CONTENTEDITABLE_ATTR)
  })
}

const ICONS = {
  code: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 9-3 3 3 3M16 9l3 3-3 3M14 5l-4 14"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7 9m5-5 5 5M5 15v4h14v-4"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>',
}

function Icon({ name }) {
  return <span className="icon" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
}

const COLOR_PRESETS = [
  { name: '빨강', text: '#991b1b', highlight: '#fee2e2' },
  { name: '주황', text: '#9a3412', highlight: '#ffedd5' },
  { name: '노랑', text: '#854d0e', highlight: '#fef3c7' },
  { name: '초록', text: '#166534', highlight: '#dcfce7' },
  { name: '파랑', text: '#1e40af', highlight: '#dbeafe' },
  { name: '보라', text: '#6b21a8', highlight: '#f3e8ff' },
  { name: '회색', text: '#334155', highlight: '#e2e8f0' },
]

const COLOR_LABELS = { text: '글자색', highlight: '글자 배경색' }

function ColorPalette({ kind, left, focusOnOpen, onApply }) {
  const initialColor = kind === 'text' ? COLOR_PRESETS[0].text : COLOR_PRESETS[2].highlight
  const [customColor, setCustomColor] = useState(initialColor)
  const paletteRef = useRef(null)

  useEffect(() => {
    if (focusOnOpen) paletteRef.current.querySelector('button')?.focus()
  }, [focusOnOpen])

  return (
    <div ref={paletteRef} id="color-palette" className="color-palette" role="group" aria-label={COLOR_LABELS[kind]} style={{ left }}>
      <strong>{COLOR_LABELS[kind]}</strong>
      <div className="color-presets">
        {COLOR_PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            className="color-swatch"
            style={{ backgroundColor: preset[kind] }}
            aria-label={preset.name}
            title={preset.name}
            onClick={() => onApply(preset[kind])}
          />
        ))}
      </div>
      <button type="button" className="clear-color" onClick={() => onApply(null)}>색상 적용 없음</button>
      <div className="custom-color">
        <label>
          <input type="color" value={customColor} onChange={(event) => setCustomColor(event.target.value)} />
          RGB 직접 선택
        </label>
        <button type="button" onClick={() => onApply(customColor)}>적용</button>
      </div>
    </div>
  )
}

function App() {
  const [source, setSource] = useState(SAMPLE_HTML)
  const [previewHtml, setPreviewHtml] = useState(SAMPLE_HTML)
  const [folding, setFolding] = useState(true)
  const [hasHiddenSections, setHasHiddenSections] = useState(false)
  const [showHiddenSections, setShowHiddenSections] = useState(false)
  const [fileName, setFileName] = useState('새 문서.html')
  const [status, setStatus] = useState('편집 준비됨')
  const [copied, setCopied] = useState(false)
  const [palette, setPalette] = useState(null)
  const [mobilePanel, setMobilePanel] = useState('preview')
  const [sourceWidth, setSourceWidth] = useState(() => {
    const savedWidth = Number(window.localStorage.getItem('html-previewer-source-width'))
    return savedWidth >= 18 && savedWidth <= 70 ? savedWidth : 38
  })
  const [isSourceCollapsed, setIsSourceCollapsed] = useState(() => (
    window.localStorage.getItem('html-previewer-source-collapsed') === 'true'
  ))
  const iframeRef = useRef(null)
  const fileInputRef = useRef(null)
  const statusTimerRef = useRef(null)
  const workspaceRef = useRef(null)
  const savedSelectionRef = useRef(null)
  const paletteSelectionRef = useRef(null)
  const formatControlsRef = useRef(null)
  const assetsRef = useRef(null)
  if (!assetsRef.current) assetsRef.current = createEmbeddedData()
  const sourceRef = useRef(SAMPLE_HTML)
  const previewSourceRef = useRef(SAMPLE_HTML)
  const foldingRef = useRef(true)
  const previewTimerRef = useRef(null)
  const previewDragRef = useRef(false)
  const frameReadyRef = useRef(false)
  const observerRef = useRef(null)
  const observedChangesRef = useRef([])
  const fileRequestRef = useRef(0)
  const bomRef = useRef(false)

  const updateSource = (html) => {
    sourceRef.current = html
    setSource(html)
  }

  const takePreviewChanges = () => {
    const changes = observedChangesRef.current.concat(observerRef.current?.takeRecords() ?? [])
    observedChangesRef.current = []
    return changes
  }

  const refreshPreview = (html, force = false) => {
    window.clearTimeout(previewTimerRef.current)
    if (force || html !== previewSourceRef.current) closePalette()
    const frame = iframeRef.current
    const previous = previewSourceRef.current
    const patched = !force && foldingRef.current && frameReadyRef.current &&
      patchPreviewText(previous, html, frame?.contentDocument)
    previewSourceRef.current = html
    if (patched) {
      takePreviewChanges()
      return
    }
    const rendered = foldingRef.current ? assetsRef.current.preview(html) : html
    if (frame?.getAttribute('srcdoc') === rendered) {
      if (force || (frameReadyRef.current && previous !== html)) {
        frameReadyRef.current = false
        frame.srcdoc = rendered
      }
      return
    }
    frameReadyRef.current = false
    setPreviewHtml(rendered)
  }

  const editCode = (html) => {
    updateSource(html)
    if (!foldingRef.current) return
    window.clearTimeout(previewTimerRef.current)
    previewTimerRef.current = window.setTimeout(() => refreshPreview(sourceRef.current), 400)
  }

  const announce = (message) => {
    setStatus(message)
    window.clearTimeout(statusTimerRef.current)
    statusTimerRef.current = window.setTimeout(() => setStatus('변경 내용 자동 반영 중'), 2200)
  }

  const serializePreview = () => {
    const documentNode = iframeRef.current?.contentDocument
    if (!documentNode?.documentElement) return sourceRef.current
    const documentClone = documentNode.documentElement.cloneNode(true)
    documentClone.querySelector(`#${PREVIEW_FALLBACK_STYLE_ID}`)?.remove()
    documentClone.querySelectorAll(`[${COLOR_SELECTION_ATTR}]`).forEach((span) => span.removeAttribute(COLOR_SELECTION_ATTR))
    restoreInteractiveContent(documentClone)
    const doctype = documentNode.doctype ? '<!doctype html>\n' : ''
    return assetsRef.current.fromPreview(`${doctype}${documentClone.outerHTML}`)
  }

  const syncFromPreview = () => {
    if (!frameReadyRef.current) return
    const documentNode = iframeRef.current?.contentDocument
    const mutations = takePreviewChanges()
    if (!documentNode || mutations.length === 0) return
    const previous = previewSourceRef.current
    if (sourceRef.current !== previous) return

    const patched = mutations.length === 1 && mutations[0].type === 'characterData'
      ? patchSourceText(previous, mutations[0], documentNode)
      : null
    const html = patched ?? serializePreview()
    const next = foldingRef.current && patched === null ? assetsRef.current.fold(html) : html
    previewSourceRef.current = next
    updateSource(next)
    setStatus('화면에서 수정됨')
  }

  const handleFrameLoad = () => {
    closePalette()
    savedSelectionRef.current = null
    previewDragRef.current = false
    const documentNode = iframeRef.current?.contentDocument
    if (!documentNode) return
    setHasHiddenSections(Boolean(documentNode.body?.querySelector(HIDDEN_SECTION_SELECTOR)))
    if (!documentNode.getElementById(PREVIEW_FALLBACK_STYLE_ID)) {
      const fallbackStyle = documentNode.createElement('style')
      fallbackStyle.id = PREVIEW_FALLBACK_STYLE_ID
      updatePreviewFallback(fallbackStyle, showHiddenSections)
      documentNode.head?.append(fallbackStyle)
    }
    documentNode.designMode = 'on'
    prepareInteractiveContent(documentNode)
    observerRef.current?.disconnect()
    observedChangesRef.current = []
    observerRef.current = new MutationObserver((records) => {
      observedChangesRef.current.push(...records)
    })
    observerRef.current.observe(documentNode, {
      subtree: true, childList: true, attributes: true, characterData: true, characterDataOldValue: true,
    })
    frameReadyRef.current = true
    const rememberSelection = () => {
      const selection = documentNode.getSelection()
      savedSelectionRef.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    }
    documentNode.addEventListener('beforeinput', takePreviewChanges)
    documentNode.addEventListener('input', syncFromPreview)
    documentNode.addEventListener('dragstart', () => { previewDragRef.current = true })
    documentNode.addEventListener('dragend', () => { previewDragRef.current = false })
    documentNode.addEventListener('dragover', allowHtmlDrop)
    documentNode.addEventListener('drop', handleDrop)
    documentNode.addEventListener('selectionchange', () => {
      if (documentNode.hasFocus()) rememberSelection()
    })
    documentNode.addEventListener('pointerdown', closePalette)
    documentNode.addEventListener('pointerup', rememberSelection)
    setStatus('화면을 클릭해 직접 수정하세요')
  }

  const toggleHiddenSections = (event) => {
    const enabled = event.target.checked
    const documentNode = iframeRef.current?.contentDocument
    const fallbackStyle = documentNode?.getElementById(PREVIEW_FALLBACK_STYLE_ID)
    if (!fallbackStyle) return
    setShowHiddenSections(enabled)
    updatePreviewFallback(fallbackStyle, enabled)
    if (enabled) documentNode.body?.querySelector(HIDDEN_SECTION_SELECTOR)?.scrollIntoView({ block: 'start' })
  }

  useEffect(() => () => {
    window.clearTimeout(statusTimerRef.current)
    window.clearTimeout(previewTimerRef.current)
    observerRef.current?.disconnect()
    assetsRef.current.dispose()
  }, [])

  useEffect(() => {
    window.localStorage.setItem('html-previewer-source-width', String(sourceWidth))
    window.localStorage.setItem('html-previewer-source-collapsed', String(isSourceCollapsed))
  }, [sourceWidth, isSourceCollapsed])

  useEffect(() => {
    const context = document.modelContext
    if (!context?.registerTool) return undefined
    const lifecycle = new AbortController()

    Promise.resolve(context.registerTool({
      name: 'stage_html_for_editing',
      title: 'HTML 편집 준비',
      description: 'HTML 문서를 코드 패널과 편집 화면에 불러옵니다.',
      inputSchema: {
        type: 'object',
        properties: {
          html: { type: 'string', description: '편집할 전체 HTML 문서' },
          fileName: { type: 'string', description: '표시할 파일 이름' },
        },
        required: ['html'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute(input) {
        if (!input || typeof input.html !== 'string' || !input.html.trim()) {
          throw new Error('비어 있지 않은 HTML 문자열이 필요합니다.')
        }
        stageHtml(input.html)
        setFileName(typeof input.fileName === 'string' && input.fileName.trim() ? input.fileName : '가져온 문서.html')
        setMobilePanel('preview')
        setStatus('HTML을 불러왔습니다')
        return { status: 'ready', fileName: input.fileName || '가져온 문서.html' }
      },
    }, { signal: lifecycle.signal })).catch(() => {})

    return () => lifecycle.abort()
  }, [])

  const applySource = () => {
    refreshPreview(sourceRef.current)
    setMobilePanel('preview')
    announce('HTML을 화면에 적용했습니다')
  }

  const closePalette = () => {
    paletteSelectionRef.current = null
    setPalette(null)
  }

  useEffect(() => {
    if (!palette) return undefined
    const dismissOutside = (event) => {
      if (!event.target.closest('#color-palette, [data-color-trigger]')) closePalette()
    }
    const dismissWithEscape = (event) => {
      if (event.key !== 'Escape') return
      closePalette()
      palette.trigger.focus()
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', dismissWithEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', dismissWithEscape)
    }
  }, [palette])

  const openPalette = (kind, trigger, focusOnOpen) => {
    if (palette?.kind === kind) {
      closePalette()
      return
    }
    const documentNode = iframeRef.current?.contentDocument
    const selection = documentNode?.getSelection()
    // Read the live selection first, including a caret from a new click.
    const range = paletteSelectionRef.current ?? (documentNode?.hasFocus()
      ? (selection?.rangeCount ? selection.getRangeAt(0) : null)
      : savedSelectionRef.current)
    if (!frameReadyRef.current || !range || range.collapsed) {
      announce('미리보기에서 색상을 적용할 글자를 먼저 드래그해 주세요.')
      return
    }
    paletteSelectionRef.current = range.cloneRange()
    const controls = formatControlsRef.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(trigger.getBoundingClientRect().left - controls.left, controls.width - 276))
    setPalette({ kind, left, trigger, focusOnOpen })
  }

  const runCommand = (command, value = null, range = savedSelectionRef.current) => {
    const documentNode = iframeRef.current?.contentDocument
    if (!documentNode) return
    iframeRef.current.contentWindow?.focus()
    if (range?.startContainer.ownerDocument === documentNode &&
      range.startContainer.isConnected && range.endContainer.isConnected) {
      const selection = documentNode.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }
    takePreviewChanges()
    documentNode.execCommand(command, false, value)
    if (command === 'undo' || command === 'redo') {
      documentNode.querySelectorAll(`[${COLOR_SELECTION_ATTR}]`).forEach((span) => span.removeAttribute(COLOR_SELECTION_ATTR))
    }
    syncFromPreview()
  }

  const applyPaletteColor = (color) => {
    const documentNode = iframeRef.current?.contentDocument
    const range = paletteSelectionRef.current
    closePalette()
    if (!frameReadyRef.current || !documentNode || !range || range.collapsed ||
      range.startContainer.ownerDocument !== documentNode ||
      !range.startContainer.isConnected || !range.endContainer.isConnected) return

    if (color === null) {
      const edit = prepareColorRemoval(range, palette.kind)
      if (edit) runCommand('insertHTML', edit.html, edit.range)
      else iframeRef.current.contentWindow?.focus()
      return
    }

    if (palette.kind === 'highlight') {
      const command = documentNode.queryCommandSupported?.('hiliteColor') ? 'hiliteColor' : 'backColor'
      runCommand(command, color, range)
      return
    }
    applyTextColor(documentNode, range, color)
  }

  const applyTextColor = (documentNode, range, color) => {
    // Color each selected text run directly: imported HTML can have its own
    // important colors on headings, links, and nested emphasis elements.
    const fragment = range.cloneContents()
    const walker = documentNode.createTreeWalker(fragment, 4)
    const textNodes = []
    while (walker.nextNode()) textNodes.push(walker.currentNode)
    textNodes.forEach((textNode) => {
      const span = documentNode.createElement('span')
      span.setAttribute(COLOR_SELECTION_ATTR, '')
      span.style.setProperty('color', color, 'important')
      span.style.setProperty('-webkit-text-fill-color', color, 'important')
      textNode.replaceWith(span)
      span.append(textNode)
    })
    const container = documentNode.createElement('div')
    container.append(fragment)
    // Use an editing command so the toolbar's undo/redo keeps working.
    runCommand('insertHTML', container.innerHTML, range)
    const coloredSpans = documentNode.querySelectorAll(`[${COLOR_SELECTION_ATTR}]`)
    const selection = documentNode.getSelection()
    if (coloredSpans.length && selection) {
      const coloredRange = documentNode.createRange()
      coloredRange.setStart(coloredSpans[0], 0)
      coloredRange.setEnd(coloredSpans[coloredSpans.length - 1], coloredSpans[coloredSpans.length - 1].childNodes.length)
      selection.removeAllRanges()
      selection.addRange(coloredRange)
    }
    coloredSpans.forEach((span) => span.removeAttribute(COLOR_SELECTION_ATTR))
    if (selection?.rangeCount) savedSelectionRef.current = selection.getRangeAt(0).cloneRange()
    syncFromPreview()
  }

  const copyHtml = async () => {
    const html = prepareExport()
    if (html === null) return
    try {
      try {
        await navigator.clipboard.writeText(html)
      } catch {
        const active = document.activeElement
        const buffer = document.createElement('textarea')
        buffer.className = 'visually-hidden'
        buffer.value = html
        document.body.append(buffer)
        try {
          buffer.select()
          if (!document.execCommand('copy')) throw new Error('Clipboard unavailable')
        } finally {
          buffer.remove()
          active?.focus()
        }
      }
      setCopied(true)
      announce('수정된 HTML을 복사했습니다')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      announce('클립보드를 사용할 수 없습니다. 파일로 저장해 주세요.')
    }
  }

  const stageHtml = (html, { bom = false } = {}) => {
    fileRequestRef.current += 1
    setShowHiddenSections(false)
    bomRef.current = bom
    assetsRef.current.dispose()
    assetsRef.current = createEmbeddedData()
    const next = foldingRef.current ? assetsRef.current.fold(html, { baseline: true }) : html
    updateSource(next)
    refreshPreview(next, true)
  }

  const openFile = async (file) => {
    const request = ++fileRequestRef.current
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (request !== fileRequestRef.current) return
      const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      stageHtml(new TextDecoder().decode(bytes), { bom })
      setFileName(file.name)
      setMobilePanel('preview')
      announce(`${file.name} 열기 완료`)
    } catch {
      announce('파일을 열 수 없습니다.')
    }
  }

  const loadFile = (event) => {
    const file = event.target.files?.[0]
    if (file) void openFile(file)
    event.target.value = ''
  }

  const allowHtmlDrop = (event) => {
    if (['Files', 'text/plain', 'text/html'].some((type) => event.dataTransfer?.types.includes(type))) {
      event.preventDefault()
    }
  }

  const handleDrop = (event) => {
    // A selection dragged inside the preview is part of the current document.
    if (previewDragRef.current) {
      previewDragRef.current = false
      event.preventDefault()
      return
    }
    const transfer = event.dataTransfer
    const file = transfer?.files[0]
    const html = transfer?.getData('text/plain') || transfer?.getData('text/html')
    if (!file && !html) return
    event.preventDefault()
    if (file) {
      if (/\.html?$/i.test(file.name) || file.type === 'text/html') void openFile(file)
      else announce('HTML 파일을 놓아 주세요.')
      return
    }
    stageHtml(html)
    setFileName('붙여넣은 문서.html')
    setMobilePanel('preview')
  }

  const pasteCode = (event) => {
    if (!foldingRef.current) return
    const html = event.clipboardData.getData('text/plain')
    if (!html) return
    const editor = event.currentTarget
    const start = editor.selectionStart
    const end = editor.selectionEnd
    const replaceAll = start === 0 && end === editor.value.length
    const folded = assetsRef.current.fold(html, { baseline: replaceAll })
    if (folded === html) return
    event.preventDefault()
    const displayed = folded.replace(/\r\n?/g, '\n')
    const edited = editor.value.slice(0, start) + displayed + editor.value.slice(end)
    editCode(replaceAll ? folded : editSource(sourceRef.current, edited))
    window.requestAnimationFrame(() => editor.setSelectionRange(start + displayed.length, start + displayed.length))
  }

  const toggleFolding = (event) => {
    const enabled = event.target.checked
    const html = sourceRef.current
    const next = enabled ? assetsRef.current.fold(html, { baseline: true }) : assetsRef.current.restore(html).html
    foldingRef.current = enabled
    setFolding(enabled)
    updateSource(next)
    refreshPreview(next, true)
  }

  const prepareExport = () => {
    const result = assetsRef.current.restore(sourceRef.current)
    const warnings = []
    if (result.missing.size) {
      warnings.push(`원본 데이터가 없는 토큰 ${[...result.missing].join(', ')}이(가) 남아 있습니다.`)
    }
    if (result.actualCount !== result.expectedCount) {
      warnings.push(`data URI 개수를 확인해 주세요. 처음 ${result.initialCount}개, 현재 예상 ${result.expectedCount}개, 복원 결과 ${result.actualCount}개입니다.`)
    }
    if (warnings.length && !window.confirm(`${warnings.join('\n')}\n\n현재 내용으로 계속하시겠습니까?`)) return null
    return result.html
  }

  const downloadHtml = () => {
    const html = prepareExport()
    if (html === null) return
    const blob = new Blob([bomRef.current ? '\uFEFF' : '', html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName || 'edited.html'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    announce('HTML 파일을 저장했습니다')
  }

  const resizeSourcePanel = (clientX) => {
    const bounds = workspaceRef.current?.getBoundingClientRect()
    if (!bounds?.width) return
    const nextWidth = ((clientX - bounds.left) / bounds.width) * 100
    setSourceWidth(Math.min(70, Math.max(18, nextWidth)))
  }

  const startResize = (event) => {
    event.preventDefault()
    setIsSourceCollapsed(false)
    document.body.classList.add('is-resizing')

    const handleMove = (moveEvent) => resizeSourcePanel(moveEvent.clientX)
    const stopResize = () => {
      document.body.classList.remove('is-resizing')
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', stopResize)
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', stopResize)
  }

  const handleResizeKey = (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      setIsSourceCollapsed(false)
      setSourceWidth((width) => Math.min(70, Math.max(18, width + (event.key === 'ArrowLeft' ? -2 : 2))))
    }
    if (event.key === 'Home') {
      event.preventDefault()
      setSourceWidth(18)
    }
    if (event.key === 'End') {
      event.preventDefault()
      setSourceWidth(70)
    }
  }

  const foldSummary = folding ? assetsRef.current.summary(source) : null

  return (
    <div className="app-shell" onDragOver={allowHtmlDrop} onDrop={handleDrop}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="code" /></span>
          <div>
            <strong>HTML Previewer</strong>
            <span>보이는 화면에서 바로 수정</span>
          </div>
        </div>
        <div className="header-actions">
          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept=".html,.htm,text/html"
            onChange={loadFile}
          />
          <button className="button ghost" onClick={() => fileInputRef.current?.click()}>
            <Icon name="upload" /> 파일 열기
          </button>
          <button className="button primary" onClick={copyHtml}>
            <Icon name={copied ? 'check' : 'copy'} /> {copied ? '복사 완료' : 'HTML 복사'}
          </button>
        </div>
      </header>
      <div className="data-fold-bar">
        <label>
          <input type="checkbox" checked={folding} onChange={toggleFolding} />
          base64 자동 접기
        </label>
        <span role="status">
          {foldSummary && (foldSummary.foldedCount
            ? `data URI ${foldSummary.foldedCount}개 접힘 (${formatBytes(foldSummary.originalBytes)} → ${formatBytes(foldSummary.foldedBytes)})`
            : '접힌 data URI 없음')}
          {!folding && '자동 접기 꺼짐'}
          {foldSummary?.missing > 0 && ` · 원본 없는 토큰 ${foldSummary.missing}개`}
        </span>
        {foldSummary?.items.length > 0 && (
          <details className="data-fold-details">
            <summary>토큰 크기</summary>
            <ul>
              {foldSummary.items.map(({ id, size }) => (
                <li key={id}><code title={formatBytes(size)}>{id}</code><span>{formatBytes(size)}</span></li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <main
        ref={workspaceRef}
        className={`workspace ${isSourceCollapsed ? 'code-collapsed' : ''}`}
        style={{ '--source-width': `${sourceWidth}%` }}
      >
        <div className="mobile-tabs" role="tablist" aria-label="편집 화면 선택">
          <button className={mobilePanel === 'source' ? 'active' : ''} onClick={() => setMobilePanel('source')}>HTML 코드</button>
          <button className={mobilePanel === 'preview' ? 'active' : ''} onClick={() => setMobilePanel('preview')}>편집 화면</button>
        </div>

        <section className={`panel source-panel ${mobilePanel === 'source' ? 'mobile-active' : ''}`}>
          <div className="panel-heading">
            <div>
              <span className="eyebrow">SOURCE</span>
              <h1>HTML 코드</h1>
            </div>
            <div className="source-heading-actions">
              <button className="panel-toggle" onClick={() => setIsSourceCollapsed(true)} title="코드 패널 접기" aria-label="코드 패널 접기">‹</button>
              <button className="button compact" onClick={applySource}>화면에 적용</button>
            </div>
          </div>
          <label className="visually-hidden" htmlFor="html-source">HTML 코드 입력</label>
          <textarea
            id="html-source"
            value={source}
            onChange={(event) => editCode(editSource(sourceRef.current, event.target.value))}
            onPaste={pasteCode}
            spellCheck="false"
            aria-describedby="source-help"
          />
          <p id="source-help" className="panel-help">
            {folding ? 'HTML을 붙여넣거나 파일을 끌어 놓으세요. 코드 수정은 미리보기에 자동 적용됩니다.' : '코드를 수정한 뒤 화면에 적용하세요.'}
          </p>
        </section>

        <div
          className="panel-resizer"
          role="separator"
          aria-label="코드와 편집 화면 크기 조절"
          aria-orientation="vertical"
          aria-valuemin="18"
          aria-valuemax="70"
          aria-valuenow={Math.round(sourceWidth)}
          tabIndex="0"
          onPointerDown={startResize}
          onKeyDown={handleResizeKey}
          onDoubleClick={() => setIsSourceCollapsed(true)}
          title="드래그해서 크기 조절 · 두 번 클릭해서 코드 접기"
        ><span /></div>

        <section className={`panel preview-panel ${mobilePanel === 'preview' ? 'mobile-active' : ''}`}>
          <div className="panel-heading preview-heading">
            <div className="preview-title">
              {isSourceCollapsed && (
                <button className="panel-toggle reopen" onClick={() => setIsSourceCollapsed(false)} title="코드 패널 열기" aria-label="코드 패널 열기">›</button>
              )}
              <div>
              <span className="eyebrow">LIVE EDIT</span>
              <h2>{fileName}</h2>
              </div>
            </div>
            <div className="status" role="status"><span />{status}</div>
          </div>

          <div className="format-controls" ref={formatControlsRef}>
            <div className="format-toolbar" aria-label="텍스트 서식 도구">
              <button title="실행 취소" onMouseDown={(event) => { event.preventDefault(); runCommand('undo') }}>↶</button>
              <button title="다시 실행" onMouseDown={(event) => { event.preventDefault(); runCommand('redo') }}>↷</button>
              <span className="separator" />
              <button className="bold" title="굵게" onMouseDown={(event) => { event.preventDefault(); runCommand('bold') }}>B</button>
              <button className="italic" title="기울임" onMouseDown={(event) => { event.preventDefault(); runCommand('italic') }}>I</button>
              <button className="underline" title="밑줄" onMouseDown={(event) => { event.preventDefault(); runCommand('underline') }}>U</button>
              <span className="separator" />
              {Object.entries(COLOR_LABELS).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-expanded={palette?.kind === kind}
                  aria-controls={palette?.kind === kind ? 'color-palette' : undefined}
                  data-color-trigger=""
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => openPalette(kind, event.currentTarget, event.detail === 0)}
                >
                  <span className={`color-control-icon ${kind === 'text' ? 'text-color-icon' : 'highlight-color-icon'}`} aria-hidden="true">A</span>
                </button>
              ))}
              <span className="separator" />
              <button title="왼쪽 정렬" onMouseDown={(event) => { event.preventDefault(); runCommand('justifyLeft') }}>≡</button>
              <button title="가운데 정렬" onMouseDown={(event) => { event.preventDefault(); runCommand('justifyCenter') }}>≣</button>
              <button title="글머리 목록" onMouseDown={(event) => { event.preventDefault(); runCommand('insertUnorderedList') }}>•≡</button>
              {hasHiddenSections && (
                <label className="preview-hidden-toggle">
                  <input type="checkbox" checked={showHiddenSections} onChange={toggleHiddenSections} />
                  숨겨진 본문 표시
                </label>
              )}
              <span className="toolbar-note">아래 화면의 글자를 클릭해서 수정하세요</span>
            </div>
            {palette && (
              <ColorPalette
                key={palette.kind}
                kind={palette.kind}
                left={palette.left}
                focusOnOpen={palette.focusOnOpen}
                onApply={applyPaletteColor}
              />
            )}
          </div>

          <div className="canvas-wrap">
            <iframe
              ref={iframeRef}
              title="HTML 편집 화면"
              srcDoc={previewHtml}
              sandbox="allow-same-origin"
              onLoad={handleFrameLoad}
            />
          </div>

          <div className="preview-footer">
            <p>스크립트는 안전을 위해 실행되지 않습니다.</p>
            <button className="button ghost dark" onClick={downloadHtml}><Icon name="download" /> 파일로 저장</button>
          </div>
        </section>
      </main>
    </div>
  )
}

export default App
