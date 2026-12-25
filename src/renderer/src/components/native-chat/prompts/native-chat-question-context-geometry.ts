export const MIN_SR_FOR_INLINE_PEEK_PX = 148
export const MAX_PEEK_COPY_PX = 90
export type Sel = { start: number; end: number; dir: 'forward' | 'backward' | 'none' }

/** Scroll offset at which the in-flow header loses readable visibility and the top overlay takes over. */
export const questionHeaderScrollThreshold = (headerHeight: number): number =>
  Math.max(0, headerHeight - Math.min(36, headerHeight * 0.6))

export const maxCopyForHeight = (srH: number): number =>
  Math.max(36, Math.floor(Math.min(MAX_PEEK_COPY_PX, srH - 82) / 18) * 18)

export const getSel = (ta: HTMLTextAreaElement): Sel => ({
  start: ta.selectionStart ?? ta.value.length,
  end: ta.selectionEnd ?? ta.value.length,
  dir: ta.selectionDirection ?? 'none'
})

/** Reframes the focused caret below an active overlay; returns selection if correction would cross threshold. */
export function reframeCaretInScroll(
  ta: HTMLTextAreaElement,
  sr: HTMLElement,
  overlayH: number,
  thresholdPx: number,
  allowFallback: boolean,
  mutateScroll = true
): Sel | null {
  const tr = ta.getBoundingClientRect()
  const srr = sr.getBoundingClientRect()
  if (
    tr.height <= 0 ||
    srr.height <= 0 ||
    (tr.top >= srr.top + overlayH + 6 && tr.bottom <= srr.bottom - 6)
  ) {
    return null
  }
  const sel = getSel(ta)
  const pos = sel.dir === 'backward' ? sel.start : sel.end
  const cs = getComputedStyle(ta)
  const mirror = document.createElement('div')
  mirror.style.cssText = `position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;white-space:pre-wrap;overflow-wrap:break-word;width:${ta.clientWidth || tr.width}px;box-sizing:${cs.boxSizing};font:${cs.font};font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};line-height:${cs.lineHeight};letter-spacing:${cs.letterSpacing};word-spacing:${cs.wordSpacing};tab-size:${cs.tabSize};padding:${cs.padding};border:${cs.border};word-break:${cs.wordBreak};direction:${cs.direction}`
  mirror.textContent = ta.value.slice(0, pos)
  const marker = document.createElement('span')
  marker.textContent = ta.value.slice(pos, pos + 1) || '\u200b'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  let caretTop = 0
  let lineH = 20
  try {
    caretTop = tr.top - srr.top + sr.scrollTop + marker.offsetTop
    lineH = marker.offsetHeight || Number.parseFloat(cs.lineHeight) || 20
  } finally {
    mirror.remove()
  }
  const limit = thresholdPx + 2
  if (caretTop < sr.scrollTop + overlayH + 6) {
    const req = Math.max(0, caretTop - overlayH - 8)
    if (allowFallback && req <= limit) {
      return sel
    }
    if (mutateScroll && req > limit) {
      sr.scrollTop = req
    }
  } else if (mutateScroll && caretTop + lineH > sr.scrollTop + sr.clientHeight - 6) {
    sr.scrollTop = Math.max(sr.scrollTop, caretTop + lineH - sr.clientHeight + 8)
  }
  return null
}

export function readObservedSizes(
  sr: HTMLElement,
  hdr: HTMLElement,
  prev: { w: number; h: number; hdr: number },
  entries?: readonly ResizeObserverEntry[]
): { w: number; h: number; hdr: number } | null {
  let {
    w,
    h,
    hdr: hh
  } = entries ? prev : { w: sr.clientWidth, h: sr.clientHeight, hdr: hdr.offsetHeight }
  for (const e of entries ?? []) {
    if (e.target === sr) {
      w = e.contentRect.width
      h = e.contentRect.height
    } else if (e.target === hdr) {
      hh = e.borderBoxSize?.[0]?.blockSize || e.contentRect.height
    }
  }
  w ||= sr.clientWidth
  h ||= sr.clientHeight
  hh ||= hdr.offsetHeight
  return w > 0 && h > 0 && hh > 0 ? { w, h, hdr: hh } : null
}

export function restoreOverlayFocusTarget(opts: {
  action: 'open' | 'close' | 'return'
  origin: 'textarea' | 'trigger' | 'other'
  past: boolean
  sel: Sel | null
  optionIndex: number
  ta: HTMLTextAreaElement | null
  triggerEl: HTMLButtonElement | null
  cardEl: HTMLDivElement | null
  overlayH: number
  onReframe: (overlayH: number, allowFallback: boolean) => void
}): void {
  const { action, origin, past, sel, optionIndex, ta, triggerEl, cardEl, overlayH, onReframe } =
    opts
  if (origin === 'textarea' && ta) {
    ta.focus({ preventScroll: true })
    if (sel) {
      ta.setSelectionRange(sel.start, sel.end, sel.dir)
    }
    if (past && overlayH > 0) {
      onReframe(overlayH, action === 'open')
    }
  } else if (action === 'open' || (past && (action === 'close' || origin === 'trigger'))) {
    ;(triggerEl ?? cardEl)?.focus({ preventScroll: true })
  } else {
    const rows = cardEl?.querySelectorAll<HTMLButtonElement>('[data-native-chat-question-option]')
    ;((optionIndex >= 0 ? rows?.[optionIndex] : null) ?? cardEl)?.focus({ preventScroll: true })
  }
}
