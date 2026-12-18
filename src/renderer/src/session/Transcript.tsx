import { CodeBlock } from '@/components/ai-elements/code-block'
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Message, MessageContent, MessageResponse } from '@/components/ai-elements/message'
import { Reasoning, ReasoningContent, ReasoningTrigger } from '@/components/ai-elements/reasoning'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
  toolCodeClassName,
} from '@/components/ai-elements/tool'
import { cn } from '@/lib/utils'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { CheckIcon, ChevronRightIcon, CopyIcon, PencilIcon } from 'lucide-react'
import { type ComponentProps, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ImageAttachment, Item, QueuedMessage, ToolView, UserInput } from '../../../shared/agent'
import { fileLinkProps, useOpenFile } from './FileLinks'
import { useStickToBottomContext } from 'use-stick-to-bottom'
import { Button } from '@/components/ui/button'
import { errorMessage } from '../api'
import { useIsCompact } from '../phone/compact'
import { AttachmentPreview } from './AttachmentPreview'
import { imageInputHandlers, imageUrl, prepareImages } from './images'
import { type AttachmentState, attachImages } from './session-draft'
import { WorkingAnimation } from './WorkingAnimation'

/** `onEdit` sends an updated copy of a past message of the user's; leave it out while that can't be done. */
export function Transcript({ items, working, queued, onEdit }: {
  items: Item[]
  working: boolean
  queued: QueuedMessage[]
  onEdit?: (itemId: string, input: UserInput) => Promise<void>
}) {
  const children = new Map<string, Item[]>()
  const topLevel: Item[] = []
  for (const item of items) {
    const parentId = 'parentId' in item ? item.parentId : undefined
    if (parentId) children.set(parentId, [...(children.get(parentId) ?? []), item])
    else topLevel.push(item)
  }
  const groups = groupActivity(topLevel)
  const lastGroup = groups.at(-1)
  const last = items.at(-1)

  return (
    <Conversation className="min-h-0 select-text" initial="instant">
      <ConversationContent className="mx-auto max-w-3xl gap-4 px-4 py-6">
        {groups.map((group) =>
          Array.isArray(group) ? (
            <Activity
              key={group[0]!.id}
              items={group}
              nested={children}
              live={working && group === lastGroup}
              streamingId={working ? last?.id : undefined}
            />
          ) : (
            <ItemView key={group.id} item={group} nested={children} streaming={working && group === last} onEdit={onEdit} />
          ),
        )}
        {working && !Array.isArray(lastGroup) && (
          <ActivityRow live>Working…</ActivityRow>
        )}
      </ConversationContent>
      <ScrollOnQueue queued={queued} />
      <ConversationScrollButton />
    </Conversation>
  )
}

function ScrollOnQueue({ queued }: { queued: QueuedMessage[] }) {
  const { scrollToBottom } = useStickToBottomContext()
  const previous = useRef(new Set(queued.map(({ id }) => id)))
  useLayoutEffect(() => {
    const added = queued.some(({ id }) => !previous.current.has(id))
    previous.current = new Set(queued.map(({ id }) => id))
    if (added) void scrollToBottom({ animation: 'instant' })
  }, [queued, scrollToBottom])
  return null
}

const isActivity = (item: Item) => item.kind === 'toolCall' || item.kind === 'reasoning'

/** Runs of tool calls and thinking collapse into one row between the messages. */
function groupActivity(items: Item[]): (Item | Item[])[] {
  const groups: (Item | Item[])[] = []
  for (const item of items) {
    const previous = groups.at(-1)
    if (!isActivity(item)) groups.push(item)
    else if (Array.isArray(previous)) previous.push(item)
    else groups.push([item])
  }
  return groups
}

/**
 * The turn's one working indicator lives on the latest run of activity, or on
 * a row of its own while the agent is between items.
 */
function Activity({
  items,
  nested,
  live,
  streamingId,
}: {
  items: Item[]
  nested: Map<string, Item[]>
  live: boolean
  streamingId: string | undefined
}) {
  return (
    <Collapsible className="group/activity">
      <CollapsibleTrigger className="w-full">
        <ActivityRow live={live} expandable>
          {live ? currentActivity(items) : summarise(items)}
        </ActivityRow>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1 mb-2 ml-1.5 flex flex-col gap-0.5 border-l pl-4">
        {items.map((item) => (
          <ItemView key={item.id} item={item} nested={nested} streaming={item.id === streamingId} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ActivityRow({ live, expandable = false, children }: { live: boolean; expandable?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'text-muted-foreground text-ui -mx-1.5 flex h-[26px] items-center gap-2 rounded-sm px-1.5 text-left',
        expandable && 'hover:bg-accent hover:text-foreground',
      )}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center">
        {live ? <WorkingAnimation /> : <span className="size-1.5 rounded-full bg-current" />}
      </span>
      <span className="min-w-0 truncate">{children}</span>
      {expandable && (
        <ChevronRightIcon className="ml-auto size-3.5 shrink-0 opacity-0 transition-transform group-hover/activity:opacity-100 group-data-[state=open]/activity:rotate-90 group-data-[state=open]/activity:opacity-100" />
      )}
    </div>
  )
}

function currentActivity(items: Item[]): string {
  const running = items.findLast((item) => item.kind === 'toolCall' && item.status === 'running')
  if (running?.kind === 'toolCall') return running.title
  return items.at(-1)?.kind === 'reasoning' ? 'Thinking…' : 'Working…'
}

function summarise(items: Item[]): string {
  let thought = false
  let commands = 0
  let questions = 0
  const files = new Set<string>()
  const tools = new Map<string, number>()
  for (const item of items) {
    if (item.kind === 'reasoning') thought = true
    if (item.kind !== 'toolCall') continue
    const { view } = item
    if (view.type === 'command') commands++
    else if (view.type === 'fileChange') view.changes.forEach((change) => files.add(change.path))
    else if (view.type === 'question') questions += view.questions.length
    else {
      // MCP tools arrive as mcp__server__tool.
      const name = view.name.split('__').at(-1)!
      tools.set(name, (tools.get(name) ?? 0) + 1)
    }
  }
  const parts = [
    thought && 'thought',
    commands && `ran ${plural(commands, 'command')}`,
    files.size && `edited ${plural(files.size, 'file')}`,
    questions && `asked ${plural(questions, 'question')}`,
    ...[...tools].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)),
  ].filter(Boolean) as string[]
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Editing sends the revised message in a new session branched from just before it. */
function UserMessage({ item, onEdit }: {
  item: Extract<Item, { kind: 'userMessage' }>
  onEdit?: (itemId: string, input: UserInput) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <MessageEditor
        item={item}
        onCancel={() => setEditing(false)}
        onSubmit={onEdit && ((input) => onEdit(item.id, input))}
      />
    )
  }
  return (
    <div className="group/user ml-auto flex max-w-[95%] items-start justify-end gap-2">
      {onEdit && (
        <button
          type="button"
          title="Edit"
          onClick={() => setEditing(true)}
          className="text-muted-foreground hover:text-foreground mt-3 opacity-0 group-hover/user:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 compact:p-1.5 compact:opacity-100"
        >
          <PencilIcon className="size-3.5" />
        </button>
      )}
      <Message from="user" className="w-auto max-w-full">
        <MessageContent className="wrap-anywhere whitespace-pre-wrap">
          {item.images && <Thumbnails images={item.images} />}
          {item.text}
        </MessageContent>
      </Message>
    </div>
  )
}

function MessageEditor({ item, onCancel, onSubmit }: {
  item: Extract<Item, { kind: 'userMessage' }>
  onCancel: () => void
  onSubmit?: (input: UserInput) => Promise<void>
}) {
  const [text, setText] = useState(item.text)
  const [{ images, errors, attaching }, setAttachments] = useState<AttachmentState>({ images: item.images ?? [], errors: [], attaching: 0 })
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const compact = useIsCompact()
  const textarea = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    textarea.current?.setSelectionRange(item.text.length, item.text.length)
  }, [item.text])
  const hasChanges = text.trim() !== item.text || images.length !== (item.images?.length ?? 0)
    || images.some((image, index) => image !== item.images?.[index])

  function attach(files: File[]) {
    if (sending || files.length === 0) return
    void attachImages(() => prepareImages(files), (change) => setAttachments((state) => ({ ...state, ...change(state) })))
  }
  const imageInput = imageInputHandlers(attach)

  function submit() {
    if (!onSubmit || sending || attaching || (!text.trim() && !images.length)) return
    if (!hasChanges) return onCancel()
    setError(null)
    setSending(true)
    // Usually the view has moved to the new branch by now, but closing doesn't depend on it.
    onSubmit({ text: text.trim(), images }).then(onCancel, (reason: unknown) => {
      setError(errorMessage(reason))
      setSending(false)
    })
  }

  return (
    <Message from="user">
      <MessageContent
        className="ring-ring/50 w-full ring-2"
        onDragOver={imageInput.onDragOver}
        onDrop={imageInput.onDrop}
      >
        <AttachmentPreview images={images} errors={errors} onRemove={(index) => {
          if (!sending) setAttachments((state) => ({ ...state, images: state.images.filter((_, i) => i !== index) }))
        }} />
        <textarea
          ref={textarea}
          aria-label="Edit message"
          value={text}
          autoFocus
          readOnly={sending}
          onChange={(event) => setText(event.target.value)}
          onPaste={imageInput.onPaste}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && !event.shiftKey && !compact) {
              event.preventDefault()
              submit()
            } else if (event.key === 'Escape' && !sending) {
              event.preventDefault()
              onCancel()
            }
          }}
          className="field-sizing-content max-h-60 w-full resize-none bg-transparent outline-none"
        />
        {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="xs" asChild>
            <label className="cursor-pointer focus-within:ring-2">
              Add images
              <input type="file" accept="image/*" multiple disabled={sending} className="sr-only" onChange={(event) => {
                attach(Array.from(event.currentTarget.files ?? []))
                event.currentTarget.value = ''
              }} />
            </label>
          </Button>
          <Button type="button" variant="ghost" size="xs" disabled={sending} onClick={onCancel}>Cancel</Button>
          <Button type="button" size="xs" disabled={!onSubmit || sending || attaching > 0 || !hasChanges || (!text.trim() && !images.length)} onClick={submit}>
            Send in new branch
          </Button>
        </div>
      </MessageContent>
    </Message>
  )
}

/** Editing the plan's file before approving it changes the plan Claude builds. */
function Plan({ item, streaming }: { item: Extract<Item, { kind: 'plan' }>; streaming: boolean }) {
  const openFile = useOpenFile()
  const { path } = item
  return (
    <div className="bg-card space-y-3 rounded-lg border p-4">
      <div className="flex items-center gap-1">
        <h3 className="text-muted-foreground text-ui flex-1 font-medium">Plan</h3>
        {!streaming && <CopyButton text={item.text} />}
        {path && openFile && (
          <ActionButton title="Edit the plan's file" onClick={() => openFile(path)}>
            <PencilIcon className="size-3.5" />
          </ActionButton>
        )}
      </div>
      <MessageResponse isAnimating={streaming} {...fileLinkProps}>
        {item.text}
      </MessageResponse>
    </div>
  )
}

function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <ActionButton
      className={className}
      title={copied ? 'Copied' : 'Copy as Markdown'}
      aria-label={copied ? 'Copied' : 'Copy as Markdown'}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), console.error)}
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </ActionButton>
  )
}

function ActionButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn('text-muted-foreground hover:text-foreground hover:bg-accent rounded-sm p-1 compact:p-1.5', className)}
      {...props}
    />
  )
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

function ItemView({
  item,
  nested,
  streaming,
  onEdit,
}: {
  item: Item
  nested: Map<string, Item[]>
  streaming: boolean
  onEdit?: (itemId: string, input: UserInput) => Promise<void>
}) {
  switch (item.kind) {
    case 'userMessage':
      return <UserMessage item={item} onEdit={onEdit} />
    case 'agentMessage':
      return (
        <Message from="assistant" className="group/response relative">
          <MessageContent>
            <MessageResponse isAnimating={streaming} {...fileLinkProps}>
              {item.text}
            </MessageResponse>
          </MessageContent>
          {!streaming && item.text && (
            <CopyButton
              text={item.text}
              className="bg-background absolute top-0 right-0 z-10 grid place-items-center pointer-events-none opacity-0 group-hover/response:pointer-events-auto group-hover/response:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:self-end pointer-coarse:size-9 pointer-coarse:opacity-100 compact:pointer-events-auto compact:static compact:self-end compact:size-9 compact:opacity-100"
            />
          )}
        </Message>
      )
    case 'plan':
      return <Plan item={item} streaming={streaming} />
    case 'reasoning':
      // Claude Code doesn't always ask for the thinking text, leaving nothing to expand.
      if (!item.text && !streaming) {
        return (
          <div className="text-muted-foreground text-ui flex h-[26px] items-center gap-2">
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              <span className="size-1.5 rounded-full bg-current" />
            </span>
            Thought
          </div>
        )
      }
      return (
        <Reasoning className="mb-0" isStreaming={streaming} defaultOpen={false}>
          <ReasoningTrigger className="text-ui h-[26px] [&_svg]:size-3.5" />
          <ReasoningContent className="mt-1 mb-2 ml-1.5 border-l pl-4">{item.text}</ReasoningContent>
        </Reasoning>
      )
    case 'toolCall':
      return (
        // The user answered it, so the answers stay in view like their messages.
        <Tool defaultOpen={item.view.type === 'question'}>
          <ToolHeader title={item.title} status={item.status} />
          <ToolContent>
            <ToolBody view={item.view} failed={item.status === 'failed'} />
            {nested.get(item.id)?.map((child) => (
              <ItemView key={child.id} item={child} nested={nested} streaming={false} />
            ))}
          </ToolContent>
        </Tool>
      )
    case 'notice':
      return (
        <div
          className={cn(
            'text-sm',
            item.level === 'error' ? 'text-destructive whitespace-pre-wrap' : 'text-muted-foreground',
          )}
        >
          {item.text}
        </div>
      )
    case 'unknown':
      return (
        <Tool>
          <ToolHeader title={item.label} status="completed" />
          <ToolContent>
            <ToolInput input={item.raw} />
          </ToolContent>
        </Tool>
      )
  }
}

export function ToolBody({ view, failed = false }: { view: ToolView; failed?: boolean }) {
  switch (view.type) {
    case 'command':
      return (
        <>
          <CodeBlock className={cn(toolCodeClassName, '[&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere')} code={view.command} language="bash" />
          <ToolOutput output={view.output} isError={failed} />
        </>
      )
    case 'fileChange':
      return (
        <>
          {view.changes.map((change) => (
            <div key={change.path} className="space-y-1">
              <h4 className="text-muted-foreground font-mono text-xs">{change.path}</h4>
              <CodeBlock className={toolCodeClassName} code={change.diff.replace(/\n$/, '')} language="diff" />
            </div>
          ))}
          <ToolOutput output={view.output} isError={failed} />
        </>
      )
    case 'question':
      // The agent's account of the answers repeats each question with its answer.
      return view.output ? (
        <p className={cn('text-sm whitespace-pre-wrap', failed && 'text-destructive')}>{view.output}</p>
      ) : (
        view.questions.map((q, index) => (
          <p key={index} className="text-muted-foreground text-sm">
            {q.question}
          </p>
        ))
      )
    case 'generic':
      return (
        <>
          <ToolInput input={view.input} />
          <ToolOutput output={view.output} isError={failed} />
        </>
      )
  }
}

export function Thumbnails({ images }: { images: ImageAttachment[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((image, index) => (
        <img
          key={index}
          src={imageUrl(image)}
          alt=""
          className="max-h-32 max-w-48 rounded-md border object-contain"
        />
      ))}
    </div>
  )
}
