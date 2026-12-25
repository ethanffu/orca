// Pieces of the question card: another surface's look and draft for it, Enter on the card, Escape to fold it, and its box classes.
import { useCallback, useEffect, useEffectEvent, type RefObject } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { cn } from '@/lib/class-names'
import { NativeChatQuestionOption } from './NativeChatQuestionOption'
import { NativeChatQuestionText } from './NativeChatQuestionText'
import type { AgentJournalFreeTextInput } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AskAnswerSelection } from '../../../../../shared/native-chat/input/questions/native-chat-ask-answer'
import type { AskPrompt } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import type { NativeChatQuestionAttachments } from './use-native-chat-question-attachments'

/** Another surface's own look for the question card. */
export type NativeChatQuestionCardLook = {
  /** The outer frame, where the surface's fill and gutter differ from chat's. */
  frameClassName?: string
  /** Emphasis on the bordered body. */
  surfaceClassName?: string
  /** A line below the band question (who asks, and that it waits on you). */
  header?: React.ReactNode
  /** Draws the question's words in place of the plain heading (an item clamps a long ask). */
  renderQuestion?: (content: string) => React.ReactNode
}

/** An answer in progress the card starts from and reports back to, kept by its surface across remounts
 *  (an item's ask keeps the owner's picks and words until they send or recover them). */
export type NativeChatQuestionCardDraft = {
  selections: number[][]
  otherText: string[]
  onChange: (selections: number[][], otherText: string[]) => void
}

export type NativeChatQuestionCardProps = {
  prompt: AskPrompt
  /** Whether the snapshotted answer is still being delivered to the agent. */
  isSubmitting?: boolean
  isCancelling?: boolean
  /** Deliver the chosen answer (per-question option indices + free text). */
  onAnswer: (selections: AskAnswerSelection[]) => void
  allowOther?: boolean | readonly boolean[]
  freeTextInputs?: readonly (AgentJournalFreeTextInput | undefined)[]
  /** Dismiss the prompt (sends Escape to the agent). Without it (an item's question has nothing
   *  to dismiss) the card has no ×, and an unanswered last step shows Submit, off, instead of Skip. */
  onCancel?: () => void
  /** A caller that can dismiss but needs every answer returns to an unanswered step. */
  requiresEveryAnswer?: boolean
  /** Fold the card to a strip and give the input back, writing nothing; Escape does too. */
  onCollapse?: () => void
  /** Take focus when the card takes the input region; number keys pick while it holds. */
  shouldFocus?: boolean
  /** Paste target while the card replaces the composer. */
  answerInputRef?: RefObject<HTMLTextAreaElement | null>
  /** Another surface's own look for the card (an item page's open question). */
  look?: NativeChatQuestionCardLook
  draft?: NativeChatQuestionCardDraft
  /** The prompt's identity in its chat, so a half-made answer survives the chat view being released. */
  memoryKey?: string
  /** A card drawn flush on top (the dock's usage-limit card); the card squares its top corners under it. */
  joinedAbove?: React.ReactNode
  attachments?: NativeChatQuestionAttachments
}

/** Reports the card's picks and words to its draft as they change. */
export function useReportNativeChatQuestionDraft(
  draft: NativeChatQuestionCardDraft | undefined,
  selections: number[][],
  otherText: string[]
): void {
  const report = useEffectEvent(() => draft?.onChange(selections, otherText))
  useEffect(() => report(), [selections, otherText])
}

/** Escape closes an active context overlay first, then folds the card unless it comes from a text field. */
export function foldNativeChatQuestionOnEscape(
  event: React.KeyboardEvent,
  collapse: (() => void) | undefined,
  controllerRef?: RefObject<NativeChatQuestionContextHandle | null>
): void {
  if (event.key !== 'Escape' || event.nativeEvent.isComposing) {
    return
  }
  if (controllerRef?.current?.handleEscape()) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (collapse && !isEditableTarget(event.target)) {
    event.preventDefault()
    event.stopPropagation()
    collapse()
  }
}

export type NativeChatQuestionContextHandle = {
  handleEscape: () => boolean
  returnToDraft: () => void
}

export function useSyncTextareaRef(
  localRef: RefObject<HTMLTextAreaElement | null>,
  externalRef?: RefObject<HTMLTextAreaElement | null>
): (node: HTMLTextAreaElement | null) => void {
  return useCallback(
    (node: HTMLTextAreaElement | null): void => {
      localRef.current = node
      if (externalRef) {
        externalRef.current = node
      }
    },
    [localRef, externalRef]
  )
}

export function NativeChatQuestionOptionsList({
  options,
  selected,
  disabled,
  onPick
}: {
  options: readonly AskPrompt['questions'][number]['options'][number][]
  selected: readonly number[]
  disabled: boolean
  onPick: (index: number, via?: 'pointer' | 'enter') => void
}): React.JSX.Element | null {
  if (options.length === 0) {
    return null
  }
  return (
    <div
      data-native-chat-dock-floor-items={2}
      className="native-chat-question-card-options min-h-0 shrink-0 overflow-visible px-3.5 pt-2.5 pb-1"
    >
      <div data-native-chat-dock-content className="flex flex-col gap-1.5">
        {options.map((opt, i) => (
          <NativeChatQuestionOption
            key={`${i}:${opt.label}`}
            badge={String(i + 1)}
            label={opt.label}
            description={opt.description}
            preview={opt.preview}
            selected={selected.includes(i)}
            disabled={disabled}
            onSelect={() => onPick(i)}
            onEnter={() => onPick(i, 'enter')}
          />
        ))}
      </div>
    </div>
  )
}

export function renderNativeChatQuestionContent(
  content: string,
  look?: NativeChatQuestionCardLook
): React.ReactNode {
  return look?.renderQuestion ? (
    look.renderQuestion(content)
  ) : (
    <NativeChatQuestionText
      content={content}
      className="break-words [overflow-wrap:anywhere] [&_p]:my-0 [&_.native-chat-p+p]:mt-2"
    />
  )
}

const FOOTER_SECONDARY_BTN =
  'inline-flex h-8 shrink-0 items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground/45 disabled:opacity-50'

export function NativeChatQuestionBackButton({
  show,
  disabled,
  onBack
}: {
  show: boolean
  disabled: boolean
  onBack: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  return show ? (
    <button
      type="button"
      disabled={disabled}
      onClick={onBack}
      className={`${FOOTER_SECONDARY_BTN} px-3 @max-[17rem]/question-footer:px-1.5 text-[length:calc(var(--chat-ui-size,var(--text-sm))*13/14)] font-semibold`}
    >
      {t('components.native-chat.question.back', 'Back')}
    </button>
  ) : null
}

export function NativeChatQuestionBackToDraftButton({
  show,
  disabled,
  buttonRef,
  onReturn
}: {
  show: boolean
  disabled: boolean
  buttonRef: RefObject<HTMLButtonElement | null>
  onReturn: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  return show ? (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      onClick={onReturn}
      className={`${FOOTER_SECONDARY_BTN} px-2.5 text-xs font-medium`}
    >
      {t('components.native-chat.question.backToDraft', 'Back to draft')}
    </button>
  ) : null
}

/** Enter on the card itself confirms an answered step; a child's own Enter never lands here as target.
 *  True when it took the key. */
export function confirmNativeChatQuestionOnCardEnter(
  event: React.KeyboardEvent,
  answered: boolean,
  confirm: () => void
): boolean {
  const modified = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat
  if (
    event.key !== 'Enter' ||
    event.target !== event.currentTarget ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    modified
  ) {
    return false
  }
  event.preventDefault()
  if (answered) {
    confirm()
  }
  return true
}

/** The bordered body under the band. */
export function nativeChatQuestionSurfaceClassName(
  joined: boolean,
  look?: NativeChatQuestionCardLook
): string {
  return cn(
    'native-chat-question-card-surface relative z-[1] flex min-h-0 flex-col overflow-hidden rounded-xl border border-primary/28 bg-chat-canvas bg-[linear-gradient(var(--chat-composer-surface),var(--chat-composer-surface))]',
    joined ? 'rounded-t-none' : 'shadow-sm',
    look?.surfaceClassName
  )
}

export function nativeChatQuestionFooterClassName(typedOnly: boolean, hasBack: boolean): string {
  return cn(
    'native-chat-question-card-footer relative flex shrink-0 flex-wrap items-center justify-start gap-x-2 gap-y-1',
    typedOnly ? 'px-3.5 py-2' : 'px-3.5 pt-3 pb-3.5',
    hasBack && '@container/question-footer'
  )
}
