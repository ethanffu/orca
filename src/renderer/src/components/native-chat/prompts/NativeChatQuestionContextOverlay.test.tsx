// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getByRole, queryByRole } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeChatQuestionCard, type NativeChatQuestionCardProps } from './NativeChatQuestionCard'
import { questionHeaderScrollThreshold } from './NativeChatQuestionContextOverlay'
import { isMacPlatform } from '../pane/routing/native-chat-shortcut'
import { TooltipProvider } from '@/components/ui/tooltip'

type ResizeCallback = (entries: ResizeObserverEntry[]) => void

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
let resizeCallbacks: ResizeCallback[] = []

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  resizeCallbacks = []
  vi.stubGlobal(
    'ResizeObserver',
    class MockResizeObserver implements ResizeObserver {
      private cb: ResizeCallback
      constructor(cb: ResizeCallback) {
        this.cb = cb
        resizeCallbacks.push(cb)
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {
        resizeCallbacks = resizeCallbacks.filter((item) => item !== this.cb)
      }
    }
  )
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderCard(
  props: Partial<NativeChatQuestionCardProps> & Pick<NativeChatQuestionCardProps, 'prompt'>
): void {
  container.setAttribute('data-native-chat-root', 'true')
  act(() => {
    root.render(
      <TooltipProvider>
        <NativeChatQuestionCard onAnswer={() => {}} onCancel={() => {}} shouldFocus {...props} />
      </TooltipProvider>
    )
  })
}

function pressKey(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

function fireResize(
  scrollEl: HTMLElement,
  headerEl: HTMLElement,
  dims: { srWidth: number; srHeight: number; headerH: number }
): void {
  const entries: ResizeObserverEntry[] = [
    {
      target: scrollEl,
      contentRect: new DOMRect(0, 0, dims.srWidth, dims.srHeight),
      borderBoxSize: [{ blockSize: dims.srHeight, inlineSize: dims.srWidth }],
      contentBoxSize: [{ blockSize: dims.srHeight, inlineSize: dims.srWidth }],
      devicePixelContentBoxSize: [{ blockSize: dims.srHeight, inlineSize: dims.srWidth }]
    },
    {
      target: headerEl,
      contentRect: new DOMRect(0, 0, dims.srWidth, dims.headerH),
      borderBoxSize: [{ blockSize: dims.headerH, inlineSize: dims.srWidth }],
      contentBoxSize: [{ blockSize: dims.headerH, inlineSize: dims.srWidth }],
      devicePixelContentBoxSize: [{ blockSize: dims.headerH, inlineSize: dims.srWidth }]
    }
  ]
  act(() => {
    for (const cb of resizeCallbacks) {
      cb(entries)
    }
  })
}

function setupOverlayGeometry(opts: {
  headerH: number
  srWidth: number
  srHeight: number
  compactOverlayH?: number
  expandedOverlayH?: number
  caretOffsetTop?: number
  lineHeight?: number
}): {
  state: {
    headerH: number
    srWidth: number
    srHeight: number
    expandedOverlayH: number
    caretOffsetTop: number
  }
  scrollEl: HTMLElement
  headerEl: HTMLElement
} {
  const state = {
    headerH: opts.headerH,
    srWidth: opts.srWidth,
    srHeight: opts.srHeight,
    expandedOverlayH: opts.expandedOverlayH ?? 106,
    caretOffsetTop: opts.caretOffsetTop ?? 18
  }
  const compactOverlayH = opts.compactOverlayH ?? 34
  const lineHeight = opts.lineHeight ?? 20
  const scrollEl = container.querySelector<HTMLElement>('.native-chat-question-card-scroll')!
  const headerEl = scrollEl.querySelector<HTMLElement>('[data-native-chat-dock-pinned]')!

  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this === scrollEl) {
      return state.srWidth
    }
    if (this.tagName === 'TEXTAREA') {
      return state.srWidth - 28
    }
    return 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this === scrollEl ? state.srHeight : 0
  })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this === scrollEl ? 900 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this === headerEl) {
      return state.headerH
    }
    const mode = this.getAttribute('data-native-chat-question-context-overlay')
    if (mode === 'compact') {
      return compactOverlayH
    }
    if (mode === 'expanded') {
      return state.expandedOverlayH
    }
    if (this.tagName === 'SPAN' && this.parentElement?.style.top === '-9999px') {
      return lineHeight
    }
    return 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.tagName === 'SPAN' && this.parentElement?.style.top === '-9999px') {
      return state.caretOffsetTop
    }
    return 0
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this === scrollEl) {
      return new DOMRect(0, 0, state.srWidth, state.srHeight)
    }
    if (this.tagName === 'TEXTAREA') {
      return new DOMRect(0, state.headerH - scrollEl.scrollTop, state.srWidth - 28, 420)
    }
    return new DOMRect(0, 0, state.srWidth, 40)
  })

  fireResize(scrollEl, headerEl, state)
  return { state, scrollEl, headerEl }
}

describe('NativeChatQuestionContextOverlay', () => {
  it('falls back to header + Back to draft when Full would cross header threshold, and restores selection on Esc', () => {
    const onCollapse = vi.fn()
    renderCard({
      prompt: {
        questions: [
          {
            question: 'Explain the migration plan and rollback triggers in detail.',
            multiSelect: false,
            options: []
          }
        ]
      },
      freeTextInputs: [{ multiline: true, initialValue: 'Line 1 draft text\nLine 2 more text' }],
      onCollapse
    })
    expect(questionHeaderScrollThreshold(176)).toBe(140)
    const { scrollEl } = setupOverlayGeometry({
      headerH: 176,
      srWidth: 420,
      srHeight: 220,
      expandedOverlayH: 106,
      caretOffsetTop: 18
    })
    const ta = container.querySelector<HTMLTextAreaElement>('textarea')!
    act(() => {
      ta.focus()
      ta.setSelectionRange(5, 12)
      scrollEl.scrollTop = 146
      scrollEl.dispatchEvent(new Event('scroll'))
    })
    const fullBtn = getByRole(container, 'button', { name: 'Full' })
    expect(container.querySelectorAll('[aria-label="Cancel"]')).toHaveLength(1)
    act(() => {
      fullBtn.click()
    })
    expect(scrollEl.scrollTop).toBe(0)
    const backBtn = getByRole(container, 'button', { name: 'Back to draft' })
    expect(document.activeElement).toBe(backBtn)

    pressKey({ key: 'Escape' }, backBtn)
    expect(onCollapse).not.toHaveBeenCalled()
    expect(scrollEl.scrollTop).toBe(146)
    expect(document.activeElement).toBe(ta)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([5, 12])
  })

  it('opens mid-draft Full safely and reframes caret when vertical pane growth expands Full cap', () => {
    const onCollapse = vi.fn()
    renderCard({
      prompt: {
        questions: [
          {
            question: 'Long question copy that wraps across several lines when expanded.',
            multiSelect: false,
            options: []
          }
        ]
      },
      freeTextInputs: [
        { multiline: true, initialValue: 'First paragraph\n\nMid-draft caret line' }
      ],
      onCollapse
    })
    const { state, scrollEl, headerEl } = setupOverlayGeometry({
      headerH: 176,
      srWidth: 420,
      srHeight: 152,
      expandedOverlayH: 70,
      caretOffsetTop: 164
    })
    const ta = container.querySelector<HTMLTextAreaElement>('textarea')!
    act(() => {
      ta.focus()
      ta.setSelectionRange(20, 29)
      scrollEl.scrollTop = 290
      scrollEl.dispatchEvent(new Event('scroll'))
    })
    act(() => {
      getByRole(container, 'button', { name: 'Full' }).click()
    })
    expect(scrollEl.scrollTop).toBe(262)
    expect(
      container
        .querySelector('[data-native-chat-question-context-overlay]')
        ?.getAttribute('data-native-chat-question-context-overlay')
    ).toBe('expanded')

    state.srHeight = 204
    state.expandedOverlayH = 106
    fireResize(scrollEl, headerEl, state)
    expect(scrollEl.scrollTop).toBe(226)

    pressKey({ key: 'Escape' }, ta)
    expect(onCollapse).not.toHaveBeenCalled()
    expect(
      container
        .querySelector('[data-native-chat-question-context-overlay]')
        ?.getAttribute('data-native-chat-question-context-overlay')
    ).toBe('compact')
    expect(document.activeElement).toBe(ta)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([20, 29])
  })

  it('skips caret mirror on inactive or compact growth and auto-collapses Full on shrink below 148px', () => {
    renderCard({
      prompt: {
        questions: [{ question: 'Describe the rollout risk.', multiSelect: false, options: [] }]
      },
      freeTextInputs: [{ multiline: true, initialValue: 'Draft content\nMore content' }]
    })
    const { state, scrollEl, headerEl } = setupOverlayGeometry({
      headerH: 100,
      srWidth: 420,
      srHeight: 160,
      expandedOverlayH: 70,
      caretOffsetTop: 180
    })
    const ta = container.querySelector<HTMLTextAreaElement>('textarea')!
    act(() => ta.focus())

    const surf = container.querySelector<HTMLElement>('.native-chat-question-card-surface')!
    const querySpy = vi.spyOn(surf, 'querySelector')
    const createElSpy = vi.spyOn(document, 'createElement')
    state.srHeight = 200
    fireResize(scrollEl, headerEl, state)
    expect(createElSpy).not.toHaveBeenCalled()
    expect(querySpy).not.toHaveBeenCalled()

    act(() => {
      scrollEl.scrollTop = 120
      scrollEl.dispatchEvent(new Event('scroll'))
    })
    createElSpy.mockClear()
    querySpy.mockClear()
    state.srHeight = 240
    fireResize(scrollEl, headerEl, state)
    expect(createElSpy).not.toHaveBeenCalled()
    expect(querySpy).not.toHaveBeenCalled()

    act(() => {
      getByRole(container, 'button', { name: 'Full' }).click()
    })
    expect(getByRole(container, 'button', { name: 'Less' })).toBeTruthy()
    state.srHeight = 130
    fireResize(scrollEl, headerEl, state)
    expect(queryByRole(container, 'button', { name: 'Less' })).toBeNull()
    expect(getByRole(container, 'button', { name: 'Question' })).toBeTruthy()
  })

  it('handles option-only cards cleanly with keyboard toggle focus and no accidental submit', () => {
    const onAnswer = vi.fn()
    renderCard({
      prompt: {
        questions: [
          {
            question: 'Step 1',
            multiSelect: false,
            options: [{ label: 'Alpha' }, { label: 'Beta' }]
          },
          {
            question: 'Choose the deployment region for this cluster.',
            multiSelect: false,
            options: [{ label: 'us-east' }, { label: 'eu-west' }]
          }
        ]
      },
      allowOther: false,
      onAnswer
    })
    act(() => getByRole(container, 'button', { name: 'Next question' }).click())
    const { state, scrollEl, headerEl } = setupOverlayGeometry({
      headerH: 100,
      srWidth: 420,
      srHeight: 200,
      expandedOverlayH: 88
    })
    act(() => {
      scrollEl.scrollTop = 120
      scrollEl.dispatchEvent(new Event('scroll'))
    })
    expect(
      container.querySelector('[data-native-chat-question-context-overlay]')?.textContent
    ).toContain('2/2')
    const fullBtn = getByRole(container, 'button', { name: 'Full' })
    act(() => {
      fullBtn.focus()
      fullBtn.click()
    })
    const lessBtn = getByRole(container, 'button', { name: 'Less' })
    expect(document.activeElement).toBe(lessBtn)
    pressKey({ key: 'Escape' }, lessBtn)
    expect(document.activeElement).toBe(getByRole(container, 'button', { name: 'Full' }))

    const surf = container.querySelector<HTMLElement>('.native-chat-question-card-surface')!
    const querySpy = vi.spyOn(surf, 'querySelector')
    state.srWidth = 360
    fireResize(scrollEl, headerEl, state)
    expect(querySpy).not.toHaveBeenCalled()

    state.srHeight = 130
    fireResize(scrollEl, headerEl, state)
    const qBtn = getByRole(container, 'button', { name: 'Question' })
    act(() => {
      qBtn.focus()
      qBtn.click()
    })
    const backBtn = getByRole(container, 'button', { name: 'Back to draft' })
    expect(document.activeElement).toBe(backBtn)
    pressKey({ key: 'Escape' }, backBtn)
    expect(document.activeElement).toBe(getByRole(container, 'button', { name: 'Question' }))
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('preserves live edits, caret, and unrelated focus when closing Full via Escape or Less', () => {
    renderCard({
      prompt: {
        questions: [
          {
            question: 'Explain the migration plan and rollback checks.',
            multiSelect: false,
            options: [{ label: 'Option A' }]
          }
        ]
      },
      freeTextInputs: [{ multiline: true }]
    })
    const { scrollEl } = setupOverlayGeometry({
      headerH: 140,
      srWidth: 420,
      srHeight: 200,
      expandedOverlayH: 72,
      caretOffsetTop: 260
    })
    const ta = container.querySelector<HTMLTextAreaElement>('textarea')!
    const setValue = (next: string, start: number, end = start): void => {
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        setter.call(ta, next)
        ta.dispatchEvent(new Event('input', { bubbles: true }))
        ta.setSelectionRange(start, end)
      })
    }
    setValue('Hello world suffix', 6, 11)
    act(() => {
      ta.focus()
      scrollEl.scrollTop = 200
      scrollEl.dispatchEvent(new Event('scroll'))
    })
    // Open Full with 5-char selection, replace with 1 char, then close via Escape.
    act(() => getByRole(container, 'button', { name: 'Full' }).click())
    expect(getByRole(container, 'button', { name: 'Less' })).toBeTruthy()
    setValue('Hello X suffix', 7, 7)
    pressKey({ key: 'Escape' }, ta)
    expect(document.activeElement).toBe(ta)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([7, 7])
    expect(ta.value).toBe('Hello X suffix')

    // Keyboard-open Full, then focus and edit textarea, then close via Less.
    const fullBtn = getByRole(container, 'button', { name: 'Full' })
    act(() => {
      fullBtn.focus()
      fullBtn.click()
    })
    act(() => ta.focus())
    setValue('Hello XY suffix', 8, 8)
    act(() => getByRole(container, 'button', { name: 'Less' }).click())
    expect(document.activeElement).toBe(ta)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([8, 8])
    expect(ta.value).toBe('Hello XY suffix')

    // Respect a surviving unrelated focused control on close.
    act(() => getByRole(container, 'button', { name: 'Full' }).click())
    const optionBtn = container.querySelector<HTMLButtonElement>(
      '[data-native-chat-question-option]'
    )!
    act(() => optionBtn.focus())
    pressKey({ key: 'Escape' }, optionBtn)
    expect(document.activeElement).toBe(optionBtn)
  })

  it('preserves selection on wrapper pointerdown and submits multiline only on Cmd/Ctrl+Enter', () => {
    const onAnswer = vi.fn()
    renderCard({
      prompt: {
        questions: [{ question: 'Write notes', multiSelect: false, options: [] }]
      },
      freeTextInputs: [{ multiline: true }],
      onAnswer
    })
    const ta = container.querySelector<HTMLTextAreaElement>('textarea')!
    const wrapper = ta.parentElement!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(ta, 'Alpha Beta Gamma')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      ta.focus()
      ta.setSelectionRange(6, 10)
    })
    const pointerDown = new Event('pointerdown', { bubbles: true, cancelable: true })
    act(() => {
      wrapper.dispatchEvent(pointerDown)
    })
    expect(pointerDown.defaultPrevented).toBe(true)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([6, 10])

    pressKey({ key: 'Enter' }, ta)
    expect(onAnswer).not.toHaveBeenCalled()

    const mod = isMacPlatform() ? { metaKey: true } : { ctrlKey: true }
    pressKey({ key: 'Enter', ...mod }, ta)
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: 'Alpha Beta Gamma' }])
  })
})
