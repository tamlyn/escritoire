import { randomUUID } from 'node:crypto'
import { relative } from 'node:path'
import type { SDKControlGetContextUsageResponse, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, BackgroundTask, ContextUsage, ImageAttachment, Item, ToolView } from '../../shared/agent'

// The live stream and saved history share the Messages API shapes, typed
// loosely here because history messages are untyped and new block types appear.
export type Message = { type: string; [key: string]: unknown }
type Block = { type: string; [key: string]: unknown }
type ApiMessage = { id?: string; model?: string; content: string | Block[]; usage?: ApiUsage }
type ApiUsage = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null
}

const minute = 60_000

export const exitPlanMode = 'ExitPlanMode'

export const forkedCommandPrefix = 'forked-command-'

export function planItem(id: string, input: Record<string, unknown>): Item {
  return {
    kind: 'plan',
    id,
    text: typeof input.plan === 'string' ? input.plan : '',
    ...(typeof input.planFilePath === 'string' ? { path: input.planFilePath } : {}),
  }
}

/**
 * Turns Claude messages, live or from history, into item events.
 *
 * The SDK delivers each content block of an API message as its own message,
 * in order, so a block's item id is the API message id plus its position.
 * Streamed deltas carry the same position as their block index.
 */
export class ClaudeTranscript {
  private readonly blockCounts = new Map<string, number>()
  private readonly toolCalls = new Map<string, ToolCall>()
  /** Each tool call's tool, which its view doesn't always keep. */
  private readonly toolNames = new Map<string, string>()
  private streamMessageId: string | undefined
  private usageModel: string | undefined
  /**
   * Context window sizes by model, as this session's results and breakdowns
   * give them. Not shared between sessions: Claude Code's 1M-context aliases
   * use the same model id as the standard window.
   */
  private readonly windows = new Map<string, number>
  // Claude Code also reports foreground tasks finishing; only background ones need a notice.
  private readonly backgroundTaskIds = new Set<string>()
  private tasks: { id: string; type: string; description: string }[] = []
  /** The tool that started each task, which names it better than its type: a monitor is a shell task. */
  private readonly taskTools = new Map<string, string>()
  private readonly runningForks = new Set<string>()
  /** The session a reset left, until the first message from the session it moved to. */
  private resetFrom: string | undefined

  constructor(
    private readonly cwd: string,
    private usage?: ContextUsage,
  ) {}

  map(message: Message | SDKMessage): AgentEvent[] {
    const sessionId = (message as Message).session_id
    if (this.resetFrom !== undefined && typeof sessionId === 'string' && sessionId !== this.resetFrom) {
      this.resetFrom = undefined
      return [{ type: 'conversationReset', agentSessionId: sessionId }, ...this.map(message)]
    }
    const parent = (message as Message).parent_tool_use_id as string | null | undefined
    const agentId = (message as Message).agent_id
    if (parent?.startsWith(forkedCommandPrefix) && typeof agentId === 'string') {
      return [...this.startFork(agentId, parent.slice(forkedCommandPrefix.length)), ...this.mapMessage(message, agentId)]
    }
    const forkEnded = !parent && ['assistant', 'user', 'result'].includes(message.type)
    return [
      ...(forkEnded ? this.endForks(message.type === 'result' && (message as Message).subtype !== 'success') : []),
      ...this.mapMessage(message, parent ?? undefined),
    ]
  }

  /**
   * A skill that runs as a fork has no tool call of its own: Claude Code gives
   * its messages a made-up parent, the same for every run of the skill. Its
   * subagent stands in, so each run nests under its own item.
   */
  private startFork(agentId: string, skill: string): AgentEvent[] {
    if (this.toolCalls.has(agentId)) return []
    const item: ToolCall = {
      kind: 'toolCall',
      id: agentId,
      status: 'running',
      title: `Skill: ${skill}`,
      view: { type: 'generic', name: 'Skill', input: { skill } },
    }
    this.toolCalls.set(agentId, item)
    this.toolNames.set(agentId, 'Skill')
    this.runningForks.add(agentId)
    return [upsert(item)]
  }

  /** A fork's reply ends it, as anything else the main conversation does would. */
  private endForks(failed: boolean): AgentEvent[] {
    const events = [...this.runningForks].map((id) => {
      const item = withResult(this.toolCalls.get(id)!, failed, '')
      this.toolCalls.set(id, item)
      return upsert(item)
    })
    this.runningForks.clear()
    return events
  }

  private mapMessage(message: Message | SDKMessage, parentId: string | undefined): AgentEvent[] {
    switch (message.type) {
      case 'stream_event':
        return this.mapStreamEvent((message as Message).event as Block, parentId)
      case 'assistant': {
        const apiMessage = (message as Message).message as ApiMessage
        // Claude Code reports a failed request as a reply of its own, with no usage worth showing.
        if (apiMessage.model === syntheticModel) {
          return isApiError(message as Message)
            ? [upsert({ kind: 'notice', id: (message as Message).uuid as string, level: 'error', text: textOf(apiMessage) })]
            : this.mapAssistant(apiMessage, parentId)
        }
        return [
          ...this.mapAssistant(apiMessage, parentId),
          ...(parentId ? [] : this.mapUsage(apiMessage, (message as Message).timestamp)),
        ]
      }
      case 'user':
        return this.mapUser(message as Message, parentId)
      case 'system':
        return this.mapSystem(message as Message)
      case 'result':
        return this.mapResult(message as Message)
      case 'conversation_reset':
        // Its `new_conversation_id` isn't the new session's id, which Claude Code
        // saves the transcript under and only gives on the messages that follow.
        this.usage = undefined
        this.resetFrom = (message as Message).session_id as string
        return []
      case 'prompt_suggestion':
        return [{ type: 'suggestionChanged', suggestion: (message as Message).suggestion as string }]
      default:
        return []
    }
  }

  private mapSystem(message: Message): AgentEvent[] {
    switch (message.subtype) {
      case 'compact_boundary': {
        const postTokens = (message.compact_metadata as { post_tokens?: number }).post_tokens
        if (!this.usage || postTokens === undefined) return [notice('info', 'Conversation compacted')]
        this.usage = { ...this.usage, contextTokens: postTokens, categories: undefined }
        return [notice('info', 'Conversation compacted'), { type: 'usageChanged', usage: this.usage }]
      }
      case 'init':
        return [
          {
            type: 'settingsChanged',
            settings: { model: message.model as string, permissionMode: message.permissionMode as string },
          },
        ]
      case 'status':
        return message.permissionMode
          ? [{ type: 'settingsChanged', settings: { permissionMode: message.permissionMode as string } }]
          : []
      case 'background_tasks_changed': {
        this.tasks = (message.tasks as { task_id: string; task_type: string; description: string; ambient?: boolean }[])
          .filter((task) => !task.ambient)
          .map((task) => ({ id: task.task_id, type: task.task_type, description: task.description }))
        for (const task of this.tasks) this.backgroundTaskIds.add(task.id)
        return [this.tasksChanged()]
      }
      case 'task_started': {
        const tool = this.toolNames.get(message.tool_use_id as string)
        if (!tool) return []
        this.taskTools.set(message.task_id as string, tool)
        // The task usually joins the background set before it is reported started.
        return this.tasks.some((task) => task.id === message.task_id) ? [this.tasksChanged()] : []
      }
      case 'task_notification':
        return this.backgroundTaskIds.has(message.task_id as string) && !message.skip_transcript
          ? [upsert({ kind: 'notice', id: message.uuid as string, level: 'info', text: message.summary as string })]
          : []
      default:
        return []
    }
  }

  private tasksChanged(): AgentEvent {
    const tasks = this.tasks.map(
      (task): BackgroundTask => ({
        id: task.id,
        kind: this.taskTools.get(task.id) ?? taskKind(task.type),
        description: task.description,
      }),
    )
    return { type: 'tasksChanged', tasks }
  }

  private mapUsage(message: ApiMessage, timestamp: unknown): AgentEvent[] {
    const usage = message.usage
    if (!usage || !message.model) return []
    const cacheReadTokens = usage.cache_read_input_tokens ?? 0
    const cacheWriteTokens = usage.cache_creation_input_tokens ?? 0
    const writes = usage.cache_creation
    // A request that only reads the cache doesn't say how long it lives, but
    // a read keeps the lifetime it was written with.
    const cacheTtlMs = writes?.ephemeral_1h_input_tokens
      ? 60 * minute
      : writes?.ephemeral_5m_input_tokens
        ? 5 * minute
        : this.usage?.cacheTtlMs
    // Usage carried over from history doesn't say its model, but is most likely this one's.
    const sameModel = (this.usageModel ?? message.model) === message.model
    this.usageModel = message.model
    this.usage = {
      contextTokens: (usage.input_tokens ?? 0) + cacheReadTokens + cacheWriteTokens + (usage.output_tokens ?? 0),
      contextWindow: this.windows.get(message.model) ?? (sameModel ? this.usage?.contextWindow : undefined),
      cacheReadTokens,
      cacheWriteTokens,
      cacheTtlMs,
      at: typeof timestamp === 'string' ? Date.parse(timestamp) : Date.now(),
      // Only asked for at the end of a turn, so slightly behind during one.
      categories: this.usage?.categories,
    }
    return [{ type: 'usageChanged', usage: this.usage }]
  }

  mapContextUsage(context: SDKControlGetContextUsageResponse): AgentEvent[] {
    // The same figure results give as the model's context window. Claude Code names a 1M-context model with a suffix.
    this.windows.set(context.model.replace(/\[[^\]]*\]$/, ''), context.rawMaxTokens)
    if (!this.usage) return []
    const categories = context.categories
      .filter((category) => (category.kind === 'used' || category.kind === 'buffer') && category.tokens > 0)
      .map(({ name, tokens, kind }) => ({ name, tokens, reserved: kind === 'buffer' }))
    const contextWindow = (this.usageModel && this.windows.get(this.usageModel)) || this.usage.contextWindow
    this.usage = { ...this.usage, contextWindow, categories }
    return [{ type: 'usageChanged', usage: this.usage }]
  }

  /** A request whose usage isn't reported, such as a side question, still renews the cache. */
  cacheUsed(at: number): AgentEvent[] {
    if (!this.usage) return []
    this.usage = { ...this.usage, at }
    return [{ type: 'usageChanged', usage: this.usage }]
  }

  /** Results and the context breakdown give the context window's size; until either has, usage lacks it. */
  private mapResult(result: Message): AgentEvent[] {
    const models = (result.modelUsage ?? {}) as Record<string, { contextWindow?: number }>
    for (const [model, usage] of Object.entries(models)) {
      if (usage.contextWindow) this.windows.set(model, usage.contextWindow)
    }
    const contextWindow = this.usageModel && this.windows.get(this.usageModel)
    if (!this.usage || !contextWindow || this.usage.contextWindow === contextWindow) return []
    this.usage = { ...this.usage, contextWindow }
    return [{ type: 'usageChanged', usage: this.usage }]
  }

  private mapStreamEvent(event: Block, parentId: string | undefined): AgentEvent[] {
    switch (event.type) {
      case 'message_start':
        this.streamMessageId = (event.message as ApiMessage).id
        return []
      case 'content_block_start': {
        const block = event.content_block as Block
        const id = `${this.streamMessageId}#${event.index}`
        if (block.type === 'text') {
          return [upsert({ kind: 'agentMessage', id, parentId, text: '' })]
        }
        if (block.type === 'thinking') {
          return [upsert({ kind: 'reasoning', id, parentId, text: '' })]
        }
        return []
      }
      case 'content_block_delta': {
        const delta = event.delta as Block
        const itemId = `${this.streamMessageId}#${event.index}`
        if (delta.type === 'text_delta') return [append(itemId, delta.text as string)]
        if (delta.type === 'thinking_delta') return [append(itemId, delta.thinking as string)]
        return []
      }
      default:
        return []
    }
  }

  private mapAssistant(message: ApiMessage, parentId: string | undefined): AgentEvent[] {
    if (!message.id || typeof message.content === 'string') return []
    const messageId = message.id
    return message.content.flatMap((block) => {
      const position = this.blockCounts.get(messageId) ?? 0
      this.blockCounts.set(messageId, position + 1)
      const id = `${messageId}#${position}`
      switch (block.type) {
        case 'text':
          return [upsert({ kind: 'agentMessage', id, parentId, text: block.text as string })]
        case 'thinking':
          return [upsert({ kind: 'reasoning', id, parentId, text: block.thinking as string })]
        case 'redacted_thinking':
          return []
        case 'tool_use': {
          const name = block.name as string
          const input = block.input as Record<string, unknown>
          if (name === exitPlanMode) return [upsert(planItem(block.id as string, input))]
          const item: ToolCall = {
            kind: 'toolCall',
            id: block.id as string,
            parentId,
            status: 'running',
            title: toolTitle(name, input, this.cwd),
            view: toolView(name, input, this.cwd),
          }
          this.toolCalls.set(item.id, item)
          this.toolNames.set(item.id, name)
          return [upsert(item)]
        }
        default:
          return [upsert({ kind: 'unknown', id, label: block.type, raw: block })]
      }
    })
  }

  private mapUser(message: Message, parentId: string | undefined): AgentEvent[] {
    const content = (message.message as ApiMessage).content
    const id = message.uuid as string
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content
    const text = textOf({ content })
    const images = blocks.flatMap((b) => (b.type === 'image' ? imageAttachment(b) : []))
    // Claude Code's own prompts to the model, such as skill bodies, image captions
    // and compaction summaries: `isSynthetic` live, `is_meta` in saved history.
    const synthetic = Boolean(message.isSynthetic || message.is_meta)
    const events: AgentEvent[] = []
    const item = (text || images.length) && !parentId && !synthetic ? userItem(id, text, images) : null
    if (item) {
      events.push(upsert(item))
    }
    if (typeof content === 'string') return events
    for (const block of content) {
      if (block.type !== 'tool_result') continue
      const call = this.toolCalls.get(block.tool_use_id as string)
      if (!call) continue
      const item = withResult(call, Boolean(block.is_error), resultText(block.content))
      this.toolCalls.set(item.id, item)
      events.push(upsert(item))
    }
    return events
  }
}

const interruptionMarker = /^\[Request interrupted by user[^\]]*\]$/

export function isInterruption(message: { type: string; message: unknown } | undefined): boolean {
  return message?.type === 'user' && interruptionMarker.test(textOf(message.message as ApiMessage))
}

const syntheticModel = '<synthetic>'

/**
 * A request that failed, which Claude Code reports as a synthetic reply. Only
 * live: saved history drops `error`, and other synthetic replies look the same,
 * so a failed request reloaded from history reads as a reply.
 */
export function isApiError(message: Message): boolean {
  return message.type === 'assistant' && Boolean(message.error) && (message.message as ApiMessage).model === syntheticModel
}

function textOf({ content }: Pick<ApiMessage, 'content'>): string {
  if (typeof content === 'string') return content
  return content
    .filter((b) => b.type === 'text')
    .map((b) => b.text as string)
    .join('\n')
}

/**
 * Claude Code records interruptions, background task notifications, slash
 * commands and their output as user messages. Live, a notification arrives as
 * a system message and a command's output as a synthetic reply instead.
 */
function userItem(id: string, text: string, images: ImageAttachment[]): Item | null {
  if (interruptionMarker.test(text)) return { kind: 'notice', id, level: 'info', text: 'Interrupted' }
  const notification = /^<task-notification>[\s\S]*<summary>([\s\S]*?)<\/summary>(?:\s*<event>([\s\S]*?)<\/event>)?/.exec(text)
  if (notification) {
    return { kind: 'notice', id, level: 'info', text: [notification[1], notification[2]].filter(Boolean).join(': ') }
  }
  // Skills and custom commands are saved with a `<command-message>` first.
  const command = /^(?:<command-message>[\s\S]*?<\/command-message>\s*)?<command-name>\/?([^<]*)<\/command-name>/.exec(text)
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''
    return { kind: 'userMessage', id, text: `/${command[1]} ${args}`.trim() }
  }
  // A skill forked into the background follows its output with details of the launch.
  const output = /^<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>/.exec(text)
  if (output) {
    const outputText = output[2]!.trim()
    return outputText ? { kind: 'notice', id, level: output[1] === 'stderr' ? 'error' : 'info', text: outputText } : null
  }
  return { kind: 'userMessage', id, text, ...(images.length ? { images } : {}) }
}

function imageAttachment(block: Block): ImageAttachment[] {
  const source = block.source as { type?: string; media_type?: string; data?: string } | undefined
  return source?.type === 'base64' && source.media_type && source.data
    ? [{ mediaType: source.media_type, data: source.data }]
    : []
}

const taskKinds: Record<string, string> = {
  local_bash: 'Shell',
  local_agent: 'Agent',
  local_workflow: 'Workflow',
  mcp_task: 'Tool',
}

function taskKind(taskType: string): string {
  return taskKinds[taskType] ?? taskType
}

type ToolCall = Extract<Item, { kind: 'toolCall' }>

function withResult(call: ToolCall, isError: boolean, output: string): ToolCall {
  const status = isError ? 'failed' : 'completed'
  switch (call.view.type) {
    case 'command':
    case 'generic':
    case 'question':
      return { ...call, status, view: { ...call.view, output } }
    case 'fileChange':
      // A successful edit's result only restates the change.
      return { ...call, status, view: isError ? { ...call.view, output } : call.view }
  }
}

export function upsert(item: Item): AgentEvent {
  return { type: 'itemUpserted', item }
}

function append(itemId: string, text: string): AgentEvent {
  return { type: 'textAppended', itemId, text }
}

export function notice(level: 'info' | 'error', text: string): AgentEvent {
  return upsert({ kind: 'notice', id: randomUUID(), level, text })
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Block[])
    .map((b) => (b.type === 'text' ? (b.text as string) : `[${b.type}]`))
    .join('\n')
}

export function toolView(name: string, input: Record<string, unknown>, cwd: string): ToolView {
  switch (name) {
    case 'Bash':
      return { type: 'command', command: String(input.command ?? ''), output: '' }
    case 'Edit':
      return {
        type: 'fileChange',
        changes: [
          {
            path: displayPath(input.file_path, cwd),
            diff: prefixLines(input.old_string, '-') + prefixLines(input.new_string, '+'),
          },
        ],
      }
    case 'Write':
      return {
        type: 'fileChange',
        changes: [{ path: displayPath(input.file_path, cwd), diff: prefixLines(input.content, '+') }],
      }
    case 'AskUserQuestion':
      return { type: 'question', questions: questionsOf(input) }
    default:
      return { type: 'generic', name, input }
  }
}

function questionsOf(input: Record<string, unknown>): { header: string; question: string }[] {
  if (!Array.isArray(input.questions)) return []
  return (input.questions as { header?: unknown; question?: unknown }[]).map((q) => ({
    header: String(q.header ?? ''),
    question: String(q.question ?? ''),
  }))
}

function toolTitle(name: string, input: Record<string, unknown>, cwd: string): string {
  if (name === 'AskUserQuestion') {
    const headers = questionsOf(input).map((q) => q.header).filter(Boolean)
    return headers.length ? `Asked: ${headers.join(', ')}` : 'Asked a question'
  }
  const detail =
    name === 'Bash'
      ? (input.description ?? input.command)
      : input.file_path !== undefined
        ? displayPath(input.file_path, cwd)
        : (input.description ?? input.pattern ?? input.url ?? input.query)
  return typeof detail === 'string' && detail ? `${name}: ${detail}` : name
}

function displayPath(path: unknown, cwd: string): string {
  const absolute = String(path ?? '')
  const relativePath = relative(cwd, absolute)
  return relativePath.startsWith('..') ? absolute : relativePath
}

// Edits carry the old and new text rather than a diff; showing them as removed
// and added lines is enough to read the change.
function prefixLines(text: unknown, prefix: string): string {
  if (typeof text !== 'string' || text === '') return ''
  return text.replace(/\n$/, '').split('\n').map((line) => `${prefix}${line}\n`).join('')
}
