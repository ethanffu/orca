import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '@/i18n/use-translate'
import type { AskPrompt } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import {
  renderNativeChatQuestion,
  type NativeChatQuestionCardLook
} from './NativeChatQuestionCardParts'

const UI_KEYS = ['past', 'peek', 'canPeek', 'maxCopyH', 'hasDraft'] as const
const RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground/45'
type Sel = { start: number; end: number; dir: 'forward' | 'backward' | 'none' }
type Origin = 'textarea' | 'trigger' | 'other'
type Pending = 'open' | 'close' | 'back' | 'return' | 'resize'
type Ui = { past: boolean; peek: boolean; canPeek: boolean; maxCopyH: number; hasDraft: boolean }
type FocusSnap = { origin: Origin; sel: Sel | null; opt: number }
type Dom = { surf: HTMLElement; sr: HTMLElement; hdr: HTMLElement; card: HTMLElement | null }
type State = {
  ui: Ui
  thresholdPx: number
  prev: [number, number, number]
  focus: FocusSnap
  draft: (FocusSnap & { scrollTop: number }) | null
  pending: Pending | null
  dom: Dom | null
}
type Patch = (p: Partial<Ui>) => void
const INIT_UI: Ui = { past: false, peek: false, canPeek: true, maxCopyH: 90, hasDraft: false }
const NO_FOCUS: FocusSnap = { origin: 'other', sel: null, opt: -1 }
const activeAnswerField = (surf: HTMLElement): HTMLTextAreaElement | null => {
  const el = document.activeElement
  if (!(el instanceof HTMLTextAreaElement)) {
    return null
  }
  return el.hasAttribute('data-native-chat-answer-field') && surf.contains(el) ? el : null
}
const getSel = (ta: HTMLTextAreaElement): Sel => ({
  start: ta.selectionStart ?? ta.value.length,
  end: ta.selectionEnd ?? ta.value.length,
  dir: ta.selectionDirection ?? 'none'
})
const focusEl = (el: HTMLElement | null | undefined): void => el?.focus({ preventScroll: true })

/** Scroll offset at which the in-flow header loses readable visibility and the top overlay takes over. */
export const questionHeaderScrollThreshold = (h: number): number =>
  Math.max(0, h - Math.min(36, h * 0.6))

function syncPast(s: State, patch: Patch): void {
  if (!s.dom) {
    return
  }
  const past = s.dom.sr.scrollTop > s.thresholdPx
  if (s.ui.past !== past) {
    if (past) {
      s.draft = null
    }
    patch({ past, peek: past && s.ui.peek, hasDraft: s.draft !== null })
  }
}

function reframeOrJump(s: State, ta: HTMLTextAreaElement, patch: Patch, h: number, fb: boolean) {
  if (!s.dom || !s.ui.past) {
    return
  }
  const { sr } = s.dom
  const [tr, srr] = [ta.getBoundingClientRect(), sr.getBoundingClientRect()]
  if (
    tr.height <= 0 ||
    srr.height <= 0 ||
    (tr.top >= srr.top + h + 6 && tr.bottom <= srr.bottom - 6)
  ) {
    return
  }
  const sel = getSel(ta)
  const pos = sel.dir === 'backward' ? sel.start : sel.end
  const cs = getComputedStyle(ta)
  const mirror = document.createElement('div')
  const marker = document.createElement('span')
  mirror.style.cssText = `position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;white-space:pre-wrap;overflow-wrap:break-word;width:${ta.clientWidth || tr.width}px;box-sizing:${cs.boxSizing};font:${cs.font};font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};line-height:${cs.lineHeight};letter-spacing:${cs.letterSpacing};word-spacing:${cs.wordSpacing};tab-size:${cs.tabSize};padding:${cs.padding};border:${cs.border};word-break:${cs.wordBreak};direction:${cs.direction}`
  mirror.textContent = ta.value.slice(0, pos)
  marker.textContent = ta.value.slice(pos, pos + 1) || '\u200b'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  let [caretTop, lineH] = [0, 20]
  try {
    caretTop = tr.top - srr.top + sr.scrollTop + marker.offsetTop
    lineH = marker.offsetHeight || Number.parseFloat(cs.lineHeight) || 20
  } finally {
    mirror.remove()
  }
  if (caretTop < sr.scrollTop + h + 6) {
    const req = Math.max(0, caretTop - h - 8)
    if (req <= s.thresholdPx + 2) {
      if (fb) {
        jumpToHeader(s, patch, 'textarea', sel)
      }
      return
    }
    sr.scrollTop = req
  } else if (caretTop + lineH > sr.scrollTop + sr.clientHeight - 6) {
    sr.scrollTop = Math.max(sr.scrollTop, caretTop + lineH - sr.clientHeight + 8)
  }
}

function jumpToHeader(s: State, patch: Patch, origin: Origin, sel: Sel | null): void {
  if (!s.dom) {
    return
  }
  const rows = s.dom.card?.querySelectorAll<HTMLButtonElement>('[data-native-chat-question-option]')
  s.draft = {
    scrollTop: s.dom.sr.scrollTop,
    origin,
    sel,
    opt: Array.from(rows ?? []).findIndex((r) => r.contains(document.activeElement))
  }
  s.pending = 'back'
  patch({ past: false, peek: false, hasDraft: true })
  s.dom.sr.scrollTop = 0
}

function syncGeometry(s: State, overlayEl: HTMLDivElement | null, patch: Patch): void {
  if (!s.dom) {
    return
  }
  const [w, h, hh] = [s.dom.sr.clientWidth, s.dom.sr.clientHeight, s.dom.hdr.offsetHeight]
  if (w <= 0 || h <= 0 || hh <= 0) {
    return
  }
  s.thresholdPx = questionHeaderScrollThreshold(hh)
  const canPeek = h >= 148
  const cap = Math.max(36, Math.floor(Math.min(90, h - 82) / 18) * 18)
  const [pw, ph, pcap] = s.prev
  const threatened =
    (ph > 0 && h < ph) || (pw > 0 && w !== pw) || (s.ui.peek && pcap > 0 && cap > pcap)
  const capOrModeChanged = cap !== s.ui.maxCopyH || (s.ui.peek && !canPeek)
  patch({ canPeek, maxCopyH: cap, peek: canPeek && s.ui.peek })
  const ta = s.ui.past && threatened ? activeAnswerField(s.dom.surf) : null
  if (ta) {
    if (capOrModeChanged) {
      s.pending = 'resize'
    } else if (overlayEl) {
      reframeOrJump(s, ta, patch, overlayEl.offsetHeight, s.ui.peek)
    }
  }
  s.prev = [w, h, cap]
  syncPast(s, patch)
}

function returnOverlayToDraft(s: State, patch: Patch): void {
  if (!s.draft || !s.dom) {
    return
  }
  const d = s.draft
  s.dom.sr.scrollTop = d.scrollTop
  s.focus = d
  s.draft = null
  s.pending = 'return'
  patch({ past: d.scrollTop > s.thresholdPx, hasDraft: false })
}

function toggleOverlayPeek(s: State, overlayEl: HTMLDivElement | null, patch: Patch): void {
  if (!s.dom) {
    return
  }
  const active = document.activeElement
  const ta = activeAnswerField(s.dom.surf)
  const origin: Origin = ta ? 'textarea' : overlayEl?.contains(active) ? 'trigger' : 'other'
  const sel = ta ? getSel(ta) : null
  s.focus = { origin, sel, opt: -1 }
  if (s.ui.peek) {
    s.pending = 'close'
    patch({ peek: false })
  } else if (!s.ui.canPeek) {
    jumpToHeader(s, patch, origin, sel)
  } else {
    s.pending = 'open'
    patch({ peek: true })
  }
}

function runPostCommit(
  action: Pending,
  s: State,
  patch: Patch,
  overlayH: number,
  triggerEl: HTMLButtonElement | null,
  backBtnEl: HTMLButtonElement | null
): void {
  if (action === 'back') {
    focusEl(backBtnEl)
  } else if (action === 'resize') {
    const ta = s.dom && s.ui.past && overlayH > 0 ? activeAnswerField(s.dom.surf) : null
    if (ta) {
      reframeOrJump(s, ta, patch, overlayH, s.ui.peek)
    }
  } else {
    const ta =
      s.focus.origin === 'textarea' && s.dom
        ? (activeAnswerField(s.dom.surf) ??
          s.dom.surf.querySelector<HTMLTextAreaElement>('[data-native-chat-answer-field]'))
        : null
    if (ta) {
      focusEl(ta)
      if (s.focus.sel) {
        ta.setSelectionRange(s.focus.sel.start, s.focus.sel.end, s.focus.sel.dir)
      }
      if (s.ui.past && overlayH > 0) {
        reframeOrJump(s, ta, patch, overlayH, action === 'open')
      }
    } else if (action === 'open' || (s.ui.past && s.focus.origin === 'trigger')) {
      focusEl(triggerEl ?? s.dom?.card)
    } else if (action === 'return') {
      const rows = s.dom?.card?.querySelectorAll<HTMLButtonElement>(
        '[data-native-chat-question-option]'
      )
      focusEl((s.focus.opt >= 0 ? rows?.[s.focus.opt] : null) ?? s.dom?.card)
    }
  }
}

/** Single-line sticky question context when the in-flow header scrolls out of view, with an in-place capped Full peek. */
export function NativeChatQuestionContextOverlay(props: {
  prompt: AskPrompt
  stepIndex: number
  look?: NativeChatQuestionCardLook
  disabled: boolean
  onEscapeRef: RefObject<(() => boolean) | null>
}): React.JSX.Element {
  const { onEscapeRef, stepIndex } = props
  const t = useTranslate()
  const anchorRef = useRef<HTMLSpanElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const backBtnRef = useRef<HTMLButtonElement>(null)
  const [ui, setUi] = useState<Ui>(INIT_UI)
  const [backSlotEl, setBackSlotEl] = useState<HTMLElement | null>(null)
  const st = useRef<State>({
    ui: { ...INIT_UI },
    thresholdPx: 0,
    prev: [0, 0, 0],
    focus: NO_FOCUS,
    draft: null,
    pending: null,
    dom: null
  })
  const patch: Patch = (p) => {
    const n = { ...st.current.ui, ...p }
    if (UI_KEYS.some((k) => n[k] !== st.current.ui[k])) {
      st.current.ui = n
      setUi(n)
    }
  }
  const onStepReset = useEffectEvent(() => {
    const s = st.current
    s.draft = s.pending = null
    s.focus = NO_FOCUS
    if (s.dom?.sr.scrollTop) {
      s.dom.sr.scrollTop = 0
    }
    if (s.dom?.hdr.offsetHeight) {
      s.thresholdPx = questionHeaderScrollThreshold(s.dom.hdr.offsetHeight)
    }
    patch({ past: false, peek: false, hasDraft: false })
  })
  useLayoutEffect(() => onStepReset(), [stepIndex])
  const onGeometry = useEffectEvent(() => syncGeometry(st.current, overlayRef.current, patch))
  const onScroll = useEffectEvent(() => syncPast(st.current, patch))
  const onEscape = useEffectEvent((): boolean => {
    const s = st.current
    if (s.ui.peek) {
      toggleOverlayPeek(s, overlayRef.current, patch)
    } else if (s.draft) {
      returnOverlayToDraft(s, patch)
    } else {
      return false
    }
    return true
  })
  useLayoutEffect(() => {
    const state = st.current
    onEscapeRef.current = onEscape
    const surf = anchorRef.current?.parentElement ?? null
    const sr = surf?.querySelector<HTMLElement>('.native-chat-question-card-scroll') ?? null
    const hdr = sr?.querySelector<HTMLElement>('[data-native-chat-dock-pinned]') ?? null
    state.dom =
      surf && sr && hdr
        ? { surf, sr, hdr, card: surf.closest<HTMLElement>('[data-native-chat-question-card]') }
        : null
    setBackSlotEl(surf?.querySelector<HTMLElement>('[data-native-chat-question-back-slot]') ?? null)
    const obs =
      sr && hdr && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onGeometry) : null
    if (sr && hdr) {
      onGeometry()
      sr.addEventListener('scroll', onScroll, { passive: true })
      obs?.observe(hdr)
      obs?.observe(sr)
    }
    return () => {
      onEscapeRef.current = null
      state.dom = null
      setBackSlotEl(null)
      obs?.disconnect()
      sr?.removeEventListener('scroll', onScroll)
      if (sr) {
        sr.style.scrollPaddingTop = ''
      }
    }
  }, [onEscapeRef])
  const onPostCommit = useEffectEvent(() => {
    const s = st.current
    const h = overlayRef.current?.offsetHeight ?? 0
    if (s.dom) {
      s.dom.sr.style.scrollPaddingTop = ui.past && h > 0 ? `${h + 6}px` : ''
    }
    if (s.pending) {
      const action = s.pending
      s.pending = null
      runPostCommit(action, s, patch, h, triggerRef.current, backBtnRef.current)
      s.focus = { ...s.focus, opt: -1 }
    }
  })
  useLayoutEffect(() => onPostCommit(), [ui])
  const question = props.prompt.questions[stepIndex]?.question ?? ''
  const total = props.prompt.questions.length
  const stepPrefix =
    total > 1
      ? t('components.native-chat.question.stepCompact', '{{value0}}/{{value1}}', {
          value0: stepIndex + 1,
          value1: total
        })
      : null
  const toggleLabel = ui.peek
    ? t('components.native-chat.question.less', 'Less')
    : ui.canPeek
      ? t('components.native-chat.question.full', 'Full')
      : t('components.native-chat.question.question', 'Question')
  return (
    <>
      <span ref={anchorRef} hidden />
      {ui.past ? (
        <div
          ref={overlayRef}
          data-native-chat-question-context-overlay={ui.peek ? 'expanded' : 'compact'}
          className={`absolute inset-x-0 top-0 z-[2] flex ${ui.peek ? 'items-start' : 'items-center'} gap-1.5 border-b border-primary/20 bg-chat-canvas bg-[linear-gradient(color-mix(in_srgb,var(--primary)_9%,transparent),color-mix(in_srgb,var(--primary)_9%,transparent))] px-3.5 py-1.5 shadow-xs`}
        >
          {stepPrefix ? (
            <span
              className={`shrink-0 text-xs font-medium text-muted-foreground ${ui.peek ? 'mt-0.5' : ''}`}
            >
              {stepPrefix}
            </span>
          ) : null}
          {ui.peek ? (
            <div
              style={{ maxHeight: `${ui.maxCopyH}px` }}
              className="scrollbar-sleek min-w-0 flex-1 overflow-y-auto overscroll-contain text-xs leading-4.5 text-foreground [&_p]:my-0 [&_.native-chat-p+p]:mt-1.5"
            >
              {renderNativeChatQuestion(question, props.look?.renderQuestion)}
            </div>
          ) : (
            <span
              dir="auto"
              className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
            >
              {question.replace(/\s+/g, ' ').trim()}
            </span>
          )}
          <button
            ref={triggerRef}
            type="button"
            aria-expanded={ui.peek}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleOverlayPeek(st.current, overlayRef.current, patch)}
            className={`ml-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-foreground/5 ${RING}`}
          >
            {toggleLabel}
          </button>
        </div>
      ) : null}
      {ui.hasDraft && backSlotEl
        ? createPortal(
            <button
              ref={backBtnRef}
              type="button"
              disabled={props.disabled}
              onClick={() => returnOverlayToDraft(st.current, patch)}
              className={`inline-flex h-8 shrink-0 items-center rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:opacity-50 ${RING}`}
            >
              {t('components.native-chat.question.backToDraft', 'Back to draft')}
            </button>,
            backSlotEl
          )
        : null}
    </>
  )
}
