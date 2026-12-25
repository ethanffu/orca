import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatQuestionContextHandle } from './NativeChatQuestionCardParts'
import {
  getSel,
  MAX_PEEK_COPY_PX,
  maxCopyForHeight,
  MIN_SR_FOR_INLINE_PEEK_PX,
  questionHeaderScrollThreshold,
  readObservedSizes,
  reframeCaretInScroll,
  restoreOverlayFocusTarget,
  type Sel
} from './native-chat-question-context-geometry'

export { questionHeaderScrollThreshold } from './native-chat-question-context-geometry'

type Origin = 'textarea' | 'trigger' | 'other'
type Draft = { scrollTop: number; origin: Origin; sel: Sel | null; optionIndex: number }
type Pending = 'open' | 'close' | 'back' | 'return' | 'resize'
type Ui = { past: boolean; peek: boolean; canPeek: boolean; maxCopyH: number }
type OverlayState = {
  ui: Ui
  thresholdPx: number
  prev: { w: number; h: number; hdr: number; cap: number }
  origin: Origin
  sel: Sel | null
  draft: Draft | null
  pending: Pending | null
  optionIndex: number
}
type OverlayProps = {
  stepIndex: number
  totalSteps: number
  questionPlainText: string
  questionRendered: React.ReactNode
  cardRef: RefObject<HTMLDivElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  headerRef: RefObject<HTMLDivElement | null>
  textareaRef: RefObject<HTMLTextAreaElement | null>
  returnDraftBtnRef: RefObject<HTMLButtonElement | null>
  controllerRef: RefObject<NativeChatQuestionContextHandle | null>
  hasReturnDraft: boolean
  onReturnDraftChange: (active: boolean) => void
}

const INIT_UI: Ui = { past: false, peek: false, canPeek: true, maxCopyH: MAX_PEEK_COPY_PX }

function useQuestionContextOverlayState(
  props: OverlayProps,
  overlayRef: RefObject<HTMLDivElement | null>,
  triggerRef: RefObject<HTMLButtonElement | null>
): { ui: Ui; togglePeek: () => void } {
  const { cardRef, scrollRef, headerRef, textareaRef, returnDraftBtnRef, controllerRef } = props
  const [ui, setUi] = useState<Ui>(INIT_UI)
  const st = useRef<OverlayState>({
    ui: { ...INIT_UI },
    thresholdPx: 0,
    prev: { w: 0, h: 0, hdr: 0, cap: 0 },
    origin: 'other',
    sel: null,
    draft: null,
    pending: null,
    optionIndex: -1
  })

  const patchUi = (patch: Partial<Ui>): void => {
    const c = st.current.ui
    const n = { ...c, ...patch }
    if (
      n.past !== c.past ||
      n.peek !== c.peek ||
      n.canPeek !== c.canPeek ||
      n.maxCopyH !== c.maxCopyH
    ) {
      st.current.ui = n
      setUi(n)
    }
  }

  const syncPast = (next: boolean): void => {
    const s = st.current
    if (s.ui.past !== next) {
      patchUi({ past: next, peek: next && s.ui.peek })
      if (next && s.draft) {
        s.draft = null
        props.onReturnDraftChange(false)
      }
    }
  }

  const jumpToHeader = (origin: Origin, explicitSel?: Sel | null): void => {
    const sr = scrollRef.current
    if (!sr) {
      return
    }
    const rows = cardRef.current?.querySelectorAll<HTMLButtonElement>(
      '[data-native-chat-question-option]'
    )
    const optionIndex = Array.from(rows ?? []).findIndex((r) => r.contains(document.activeElement))
    const sel =
      explicitSel !== undefined
        ? explicitSel
        : textareaRef.current
          ? getSel(textareaRef.current)
          : null
    Object.assign(st.current, {
      draft: { scrollTop: sr.scrollTop, origin, sel, optionIndex },
      pending: 'back'
    })
    patchUi({ past: false, peek: false })
    sr.scrollTop = 0
    props.onReturnDraftChange(true)
  }

  const reframe = (overlayH: number, allowFallback: boolean, mutate = true): boolean => {
    const sr = scrollRef.current
    const ta = textareaRef.current
    const fallbackSel =
      sr && ta && st.current.ui.past
        ? reframeCaretInScroll(ta, sr, overlayH, st.current.thresholdPx, allowFallback, mutate)
        : null
    if (fallbackSel) {
      jumpToHeader('textarea', fallbackSel)
    }
    return fallbackSel !== null
  }

  const returnToDraft = (): void => {
    const s = st.current
    const sr = scrollRef.current
    if (!s.draft || !sr) {
      return
    }
    sr.scrollTop = s.draft.scrollTop
    Object.assign(s, { ...s.draft, draft: null, pending: 'return' })
    patchUi({ past: sr.scrollTop > s.thresholdPx })
    props.onReturnDraftChange(false)
  }

  const togglePeek = (): void => {
    const s = st.current
    if (s.ui.peek) {
      s.pending = 'close'
      patchUi({ peek: false })
      return
    }
    if (!scrollRef.current) {
      return
    }
    const ta = textareaRef.current
    const active = document.activeElement
    s.origin =
      ta && active === ta ? 'textarea' : overlayRef.current?.contains(active) ? 'trigger' : 'other'
    s.sel = ta ? getSel(ta) : null
    if (!s.ui.canPeek) {
      jumpToHeader(s.origin, s.sel)
    } else if (s.origin !== 'textarea' || !reframe(s.ui.maxCopyH + 16, true, false)) {
      s.pending = 'open'
      patchUi({ peek: true })
    }
  }

  const onStepReset = useEffectEvent(() => {
    const s = st.current
    Object.assign(s, { draft: null, pending: null, optionIndex: -1 })
    if (headerRef.current?.offsetHeight) {
      s.prev.hdr = headerRef.current.offsetHeight
      s.thresholdPx = questionHeaderScrollThreshold(s.prev.hdr)
    }
    patchUi({ past: false, peek: false })
    props.onReturnDraftChange(false)
  })
  useLayoutEffect(() => onStepReset(), [props.stepIndex])

  const onGeometry = useEffectEvent((entries?: readonly ResizeObserverEntry[]) => {
    const sr = scrollRef.current
    const hdr = headerRef.current
    const dims = sr && hdr ? readObservedSizes(sr, hdr, st.current.prev, entries) : null
    if (!sr || !dims) {
      return
    }
    const s = st.current
    s.thresholdPx = questionHeaderScrollThreshold(dims.hdr)
    const nextCanPeek = dims.h >= MIN_SR_FOR_INLINE_PEEK_PX
    const nextCap = maxCopyForHeight(dims.h)
    const threatened =
      (s.prev.h > 0 && dims.h < s.prev.h) ||
      (s.prev.w > 0 && dims.w !== s.prev.w) ||
      (s.ui.peek && s.prev.cap > 0 && nextCap > s.prev.cap)
    const capOrModeChanged = nextCap !== s.ui.maxCopyH || (s.ui.peek && !nextCanPeek)
    patchUi({ canPeek: nextCanPeek, maxCopyH: nextCap, peek: nextCanPeek && s.ui.peek })
    if (
      s.ui.past &&
      threatened &&
      textareaRef.current &&
      document.activeElement === textareaRef.current
    ) {
      if (capOrModeChanged) {
        s.pending = 'resize'
      } else if (overlayRef.current) {
        reframe(overlayRef.current.offsetHeight, s.ui.peek)
      }
    }
    s.prev = { ...dims, cap: nextCap }
    syncPast(sr.scrollTop > s.thresholdPx)
  })

  const onControl = useEffectEvent((kind: 'scroll' | 'escape' | 'return'): boolean => {
    if (kind === 'scroll') {
      if (scrollRef.current) {
        syncPast(scrollRef.current.scrollTop > st.current.thresholdPx)
      }
      return false
    }
    if (kind === 'escape' && st.current.ui.peek) {
      togglePeek()
      return true
    }
    if (st.current.draft) {
      returnToDraft()
      return true
    }
    return false
  })

  useLayoutEffect(() => {
    controllerRef.current = {
      handleEscape: () => onControl('escape'),
      returnToDraft: () => onControl('return')
    }
    const sr = scrollRef.current
    const hdr = headerRef.current
    if (!sr || !hdr) {
      return () => {
        controllerRef.current = null
      }
    }
    const handleScroll = (): void => {
      onControl('scroll')
    }
    onGeometry()
    sr.addEventListener('scroll', handleScroll, { passive: true })
    const obs =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver((e) => onGeometry(e)) : null
    obs?.observe(hdr)
    obs?.observe(sr)
    return () => {
      controllerRef.current = null
      obs?.disconnect()
      sr.removeEventListener('scroll', handleScroll)
      sr.style.scrollPaddingTop = ''
    }
  }, [controllerRef, headerRef, scrollRef])

  const onPostCommit = useEffectEvent(() => {
    const s = st.current
    if (scrollRef.current) {
      scrollRef.current.style.scrollPaddingTop =
        ui.past && overlayRef.current ? `${overlayRef.current.offsetHeight + 6}px` : ''
    }
    const action = s.pending
    if (!action || (action === 'back' && !props.hasReturnDraft)) {
      return
    }
    s.pending = null
    const ta = textareaRef.current
    const overlayH = overlayRef.current?.offsetHeight ?? 0
    if (action === 'back') {
      returnDraftBtnRef.current?.focus({ preventScroll: true })
    } else if (action === 'resize') {
      if (s.ui.past && ta && document.activeElement === ta && overlayH > 0) {
        reframe(overlayH, s.ui.peek)
      }
    } else {
      restoreOverlayFocusTarget({
        action,
        origin: s.origin,
        past: s.ui.past,
        sel: s.sel,
        optionIndex: s.optionIndex,
        ta,
        triggerEl: triggerRef.current,
        cardEl: cardRef.current,
        overlayH,
        onReframe: (h, allowFallback) => reframe(h, allowFallback)
      })
    }
    s.optionIndex = -1
  })
  useLayoutEffect(() => onPostCommit(), [props.hasReturnDraft, ui])

  return { ui, togglePeek }
}

/** Single-line sticky question context when the in-flow header scrolls out of view, with an in-place capped Full peek. */
export function NativeChatQuestionContextOverlay(props: OverlayProps): React.JSX.Element | null {
  const t = useTranslate()
  const overlayRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { ui, togglePeek } = useQuestionContextOverlayState(props, overlayRef, triggerRef)
  if (!ui.past) {
    return null
  }
  const stepPrefix =
    props.totalSteps > 1
      ? t('components.native-chat.question.stepCompact', '{{value0}}/{{value1}}', {
          value0: props.stepIndex + 1,
          value1: props.totalSteps
        })
      : null
  const align = ui.peek ? 'items-start' : 'items-center'
  return (
    <div
      ref={overlayRef}
      data-native-chat-question-context-overlay={ui.peek ? 'expanded' : 'compact'}
      className="absolute inset-x-0 top-0 z-[2] border-b border-primary/20 bg-chat-canvas shadow-xs"
    >
      <div className={`flex ${align} gap-2 bg-primary/9 px-3.5 py-1.5`}>
        <div className={`flex min-w-0 flex-1 ${align} gap-1.5`}>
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
              {props.questionRendered}
            </div>
          ) : (
            <span
              dir="auto"
              className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
            >
              {props.questionPlainText.replace(/\s+/g, ' ').trim()}
            </span>
          )}
        </div>
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={ui.peek}
          onMouseDown={(e) => e.preventDefault()}
          onClick={togglePeek}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground/45"
        >
          {ui.peek
            ? t('components.native-chat.question.less', 'Less')
            : ui.canPeek
              ? t('components.native-chat.question.full', 'Full')
              : t('components.native-chat.question.question', 'Question')}
        </button>
      </div>
    </div>
  )
}
