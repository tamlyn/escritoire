import { CheckIcon } from 'lucide-react'
import { Fragment, type RefObject, useEffect, useRef, useState } from 'react'
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationTitle,
} from '@/components/ai-elements/confirmation'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { PendingRequest, Question, QuestionAnswers, SessionPointer } from '../../../shared/agent'
import { api } from '../api'
import { ToolBody } from './Transcript'

/** Permission requests and questions blocking the agent, oldest first. */
export function Requests({
  requests,
  pointer,
}: {
  requests: PendingRequest[]
  pointer: SessionPointer
}) {
  return requests.map((request) =>
    request.kind === 'permission' ? (
      <Confirmation key={request.id}>
        <ConfirmationTitle className="text-foreground font-medium">{request.title}</ConfirmationTitle>
        {request.view && (
          <div className="space-y-2">
            <ToolBody view={request.view} />
          </div>
        )}
        <ConfirmationActions>
          {request.options.map((option) => (
            <ConfirmationAction
              key={option.id}
              variant={option.kind === 'deny' ? 'outline' : 'default'}
              onClick={() =>
                void api.respond(pointer, request.id, { kind: 'permission', optionId: option.id })
              }
            >
              {option.label}
            </ConfirmationAction>
          ))}
        </ConfirmationActions>
      </Confirmation>
    ) : (
      <Questions
        key={request.id}
        questions={request.questions}
        onAnswer={(answers) => void api.respond(pointer, request.id, { kind: 'question', answers })}
      />
    ),
  )
}

type Choice = { selected: string[]; other: string }

const noChoice: Choice = { selected: [], other: '' }

function answerFor(choice: Choice): string {
  const other = choice.other.trim()
  return [...choice.selected, ...(other ? [other] : [])].join(', ')
}

/** Claude can ask several questions at once and takes all the answers together. */
function Questions({
  questions,
  onAnswer,
}: {
  questions: Question[]
  onAnswer: (answers: QuestionAnswers | null) => void
}) {
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const scroller = useRef<HTMLDivElement>(null)
  const moreBelow = useMoreBelow(scroller)
  const complete = questions.every((q) => answerFor(choices[q.question] ?? noChoice) !== '')

  function submit() {
    if (!complete) return
    onAnswer(
      Object.fromEntries(questions.map((q) => [q.question, answerFor(choices[q.question] ?? noChoice)])),
    )
  }

  return (
    <div className="bg-card text-card-foreground flex flex-col rounded-lg border text-sm">
      {/* The card sits outside the transcript's scroller, so it scrolls itself rather than push the composer off screen. */}
      {/* iOS hides scrollbars, so a fade shows there's more. */}
      <div
        ref={scroller}
        className={cn(
          'max-h-[50dvh] overflow-y-auto overscroll-contain',
          moreBelow && 'mask-b-from-[calc(100%-2.5rem)]',
        )}
      >
        <div>
          {questions.map((question, index) => (
            <Fragment key={question.question}>
              {index > 0 && <hr className="mx-4" />}
              <QuestionField
                question={question}
                choice={choices[question.question] ?? noChoice}
                onChange={(choice) => setChoices((current) => ({ ...current, [question.question]: choice }))}
                onSubmit={submit}
              />
            </Fragment>
          ))}
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t px-4 py-2">
        <Button variant="ghost" size="sm" onClick={() => onAnswer(null)}>
          Dismiss
        </Button>
        <Button size="sm" disabled={!complete} onClick={submit}>
          Answer
        </Button>
      </div>
    </div>
  )
}

/** Whether the element has content scrolled out of view below. */
function useMoreBelow(ref: RefObject<HTMLElement | null>): boolean {
  const [moreBelow, setMoreBelow] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    // A pixel's slack, as scroll positions are fractional on high-density screens.
    const update = () => setMoreBelow(element.scrollTop + element.clientHeight < element.scrollHeight - 1)
    update()
    element.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    return () => {
      element.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [ref])
  return moreBelow
}

/**
 * A single-select question takes one option or the user's own answer; picking
 * either clears the other. A multi-select one takes any of them together.
 */
function QuestionField({
  question,
  choice,
  onChange,
  onSubmit,
}: {
  question: Question
  choice: Choice
  onChange: (choice: Choice) => void
  onSubmit: () => void
}) {
  const multiple = question.multiSelect

  function toggle(label: string) {
    const selected = choice.selected.includes(label)
    if (multiple) {
      onChange({
        ...choice,
        selected: selected ? choice.selected.filter((l) => l !== label) : [...choice.selected, label],
      })
    } else {
      onChange({ selected: selected ? [] : [label], other: '' })
    }
  }

  function setOther(other: string) {
    onChange({ selected: multiple || other === '' ? choice.selected : [], other })
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-2 px-4 pt-3 pb-2">
      <legend className="contents">
        <span className="flex flex-col gap-0.5">
          {question.header && (
            <span className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {question.header}
            </span>
          )}
          <span className="text-foreground font-medium">{question.question}</span>
        </span>
      </legend>
      <div role={multiple ? 'group' : 'radiogroup'} className="-mx-2 flex flex-col">
        {question.options.map((option) => {
          const checked = choice.selected.includes(option.label)
          return (
            <button
              key={option.label}
              type="button"
              role={multiple ? 'checkbox' : 'radio'}
              aria-checked={checked}
              onClick={() => toggle(option.label)}
              className={cn(
                'hover:bg-muted flex items-start gap-2.5 rounded-md px-2 py-1.5 text-left',
                checked && 'bg-muted',
              )}
            >
              <Indicator checked={checked} multiple={multiple} />
              <span className="flex min-w-0 flex-col">
                <span>{option.label}</span>
                {option.description && (
                  <span className="text-muted-foreground text-xs">{option.description}</span>
                )}
              </span>
            </button>
          )
        })}
        <label
          className={cn(
            'hover:bg-muted flex items-start gap-2.5 rounded-md px-2 py-1.5',
            choice.other.trim() && 'bg-muted',
          )}
        >
          <Indicator checked={choice.other.trim() !== ''} multiple={multiple} />
          <input
            value={choice.other}
            onChange={(event) => setOther(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                onSubmit()
              }
            }}
            placeholder="Other…"
            aria-label="Other answer"
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
      </div>
    </fieldset>
  )
}

function Indicator({ checked, multiple }: { checked: boolean; multiple: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-0.5 flex size-4 shrink-0 items-center justify-center border',
        multiple ? 'rounded-[4px]' : 'rounded-full',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
      )}
    >
      {checked && (multiple ? <CheckIcon className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />)}
    </span>
  )
}
