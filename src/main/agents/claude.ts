import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  type CanUseTool,
  type EffortLevel,
  forkSession,
  getSessionInfo,
  getSessionMessages,
  type HookCallbackMatcher,
  type McpServerConfig,
  listSessions,
  type PermissionResult,
  type PermissionMode,
  type PermissionUpdate,
  type Query,
  query,
  type SDKControlGetUsageResponse,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import {
  type AgentEvent,
  type AgentKind,
  applyEvent,
  emptySessionView,
  type ModelChoice,
  type PendingRequest,
  type PermissionOption,
  type PlanLimit,
  type Question,
  type RequestResponse,
  type SessionSettings,
  type SettingChoices,
  type SlashCommand,
  type UserInput,
} from '../../shared/agent'
import { readOnlyTools } from '../ide-tools'
import { AsyncQueue } from './async-queue'
import { loadClaudeHistory } from './claude-history'
import { ClaudeTranscript, exitPlanMode, isApiError, isInterruption, type Message, notice, planItem, toolView, upsert } from './claude-transcript'
import type { AgentAdapter, AgentRun, StartOptions } from './types'

const ideServerName = 'escritoire'

// Lets a machine pin a known-good Claude Code binary instead of the one the SDK bundles.
const claudeCodePath = () => process.env.ESCRITOIRE_CLAUDE_CODE_PATH || undefined

// Behave like ordinary Claude Code: its system prompt, CLAUDE.md and the user's settings.
const settingSources: ('user' | 'project' | 'local')[] = ['user', 'project', 'local']

const permissionModes: SettingChoices['permissionModes'] = [
  { id: 'default', label: 'Ask first' },
  { id: 'acceptEdits', label: 'Accept edits' },
  { id: 'plan', label: 'Plan' },
  { id: 'auto', label: 'Auto' },
]

/**
 * Gives Claude the IDE's tools, and refuses background Bash commands in favour
 * of the supervisor, so the user can see everything an agent leaves running.
 */
function ideOptions(ide: NonNullable<StartOptions['ide']>): {
  mcpServers: Record<string, McpServerConfig>
  hooks: { PreToolUse: HookCallbackMatcher[] }
} {
  const tool = (name: string) => `mcp__${ideServerName}__${name}`
  return {
    mcpServers: {
      [ideServerName]: {
        type: 'http',
        ...ide,
        tools: readOnlyTools.map((name) => ({ name, permission_policy: 'always_allow' })),
        // Loaded up front rather than behind tool search, so Claude knows the supervisor exists.
        alwaysLoad: true,
      },
    },
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [
            async (input) => {
              const toolInput = 'tool_input' in input ? (input.tool_input as { run_in_background?: unknown }) : {}
              if (toolInput.run_in_background !== true) return {}
              return {
                hookSpecificOutput: {
                  hookEventName: 'PreToolUse',
                  permissionDecision: 'deny',
                  permissionDecisionReason:
                    `Background commands aren't available here. Run commands that finish (tests, lint, typecheck, builds) in the foreground. ` +
                    `Start only long-running ones (dev servers, watch mode) with ${tool('start_process')} (check ${tool('list_processes')} first) ` +
                    `so the user can see them, and read their output with ${tool('read_output')}.`,
                },
              }
            },
          ],
        },
      ],
    },
  }
}

/** Claude Code against another provider's Anthropic-compatible API. */
export type ClaudeProvider = {
  kind: AgentKind
  /** Added to Claude Code's environment. Throws, with what to do, if the provider isn't set up. */
  env(): Record<string, string>
  models: ModelChoice[]
}

/**
 * A provider's sessions are Claude Code's too, so Claude lists them; the
 * session manager knows which ones the IDE started for the provider.
 */
export function createClaudeAdapter(provider?: ClaudeProvider): AgentAdapter {
  return {
    kind: provider?.kind ?? 'claude',

    createSession: async () => randomUUID(),

    async forkSession(cwd, agentSessionId, itemId) {
      const messages = await getSessionMessages(agentSessionId, { dir: cwd })
      let index = messages.findIndex((message) => message.uuid === itemId)
      // Interrupted before its turn started, Claude Code records only the interruption, so the edit replaces that.
      if (index === -1 && isInterruption(messages.at(-1))) index = messages.length - 1
      if (index === -1) throw new Error("Couldn't find that message in Claude Code's transcript.")
      // Editing the first message leaves nothing to keep.
      if (index === 0) return randomUUID()
      return (await forkSession(agentSessionId, { dir: cwd, upToMessageId: messages[index - 1]!.uuid })).sessionId
    },

    async listSessions(cwd) {
      if (provider) return []
      const sessions = await listSessions({ dir: cwd })
      return sessions.map((s) => ({
        agent: 'claude',
        agentSessionId: s.sessionId,
        title: s.customTitle ?? s.summary,
        lastActiveAt: s.lastModified,
      }))
    },

    async loadHistory(agentSessionId, cwd) {
      const messages = await loadClaudeHistory(agentSessionId, cwd)
      const transcript = new ClaudeTranscript(cwd)
      const events = messages.flatMap((m) => transcript.map(m))
      const { items, usage } = events.reduce(applyEvent, emptySessionView)
      return { items, usage }
    },

    settingChoices(cwd) {
      if (provider) return Promise.resolve({ models: provider.models, permissionModes })
      choices ??= loadSettingChoices(cwd).catch((error: unknown) => {
        choices = undefined
        throw error
      })
      return choices
    },

    listCommands: loadCommands,

    start: (options, emit) => new ClaudeRun(options, emit, provider),
  }
}

// The models are the account's and the user's settings', not the project's, so one list does.
let choices: Promise<SettingChoices> | undefined

/**
 * Asks a Claude Code process that never gets a message, which takes a fraction
 * of a second. The SDK waits indefinitely for an answer, and the setting choices
 * are kept for good, so a Claude Code that hangs would leave them loading forever.
 */
export async function probe<T>(cwd: string, ask: (probe: Query) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const input = new AsyncQueue<SDKUserMessage>()
  const probe = query({
    prompt: input,
    options: { cwd, settingSources, pathToClaudeCodeExecutable: claudeCodePath() },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Claude Code didn't answer within ${timeoutMs / 1000}s.`)), timeoutMs)
  })
  try {
    return await Promise.race([ask(probe), deadline])
  } finally {
    clearTimeout(timer)
    input.end()
    probe.close()
  }
}

function loadSettingChoices(cwd: string): Promise<SettingChoices> {
  return probe(cwd, async (probe) => {
    const models = await probe.supportedModels()
    return {
      models: models.map((m) => ({
        id: m.value,
        label: m.displayName,
        description: m.description,
        resolvedId: m.resolvedModel,
        efforts: m.supportedEffortLevels ?? [],
      })),
      permissionModes,
    }
  })
}

// The session controls change these, and would miss a change a command made.
const settingCommands = new Set(['model', 'effort'])

// Skills and commands come from the project as well as the user, so they're asked for each time.
function loadCommands(cwd: string): Promise<SlashCommand[]> {
  return probe(cwd, async (probe) => {
    const commands = new Map<string, SlashCommand>()
    for (const command of await probe.supportedCommands()) {
      if (settingCommands.has(command.name)) continue
      // Where names clash, Claude Code runs its own command.
      if (commands.has(command.name) && !command.builtin) continue
      commands.set(command.name, {
        name: command.name,
        description: command.description,
        ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
      })
    }
    return [...commands.values()]
  })
}

type Pending = {
  toolName: string
  toolInput: Record<string, unknown>
  toolUseId: string
  suggestions?: PermissionUpdate[]
  resolve: (result: PermissionResult) => void
}

// Undocumented, though the SDK has it: what `/btw` asks.
type SideQuestions = { askSideQuestion(question: string): Promise<unknown> }

/**
 * One Claude Code process for a session. It ends for good when closed, when it
 * fails or when Claude Code exits; the session starts a new run to continue.
 */
class ClaudeRun implements AgentRun {
  // Claude Code adds a message waiting in its queue to the turn between tool rounds.
  readonly takesMessagesMidTurn = true
  private readonly input = new AsyncQueue<SDKUserMessage>()
  private query: Query | undefined
  /** Settles once the query exists, or with nothing if the run ended first. */
  private readonly started: Promise<Query | undefined>
  private markStarted!: (query: Query | undefined) => void
  private readonly transcript: ClaudeTranscript
  private readonly pending = new Map<string, Pending>()
  private interrupted = false
  private errorShown = false
  private working = false
  private ended = false
  private refreshing: Promise<void> | undefined
  private nextRefresh: Promise<void> | undefined

  constructor(
    private readonly options: StartOptions,
    private readonly output: (event: AgentEvent) => void,
    private readonly provider?: ClaudeProvider,
  ) {
    this.transcript = new ClaudeTranscript(options.cwd, options.usage)
    this.started = new Promise((resolve) => (this.markStarted = resolve))
    void this.run()
  }

  send({ text, images }: UserInput): void {
    // Claude Code keeps the id in its transcript, so the message can be found there to edit.
    const id = randomUUID()
    this.emit({
      type: 'itemUpserted',
      item: { kind: 'userMessage', id, text, ...(images.length ? { images } : {}) },
    })
    this.setWorking(true)
    this.input.push({
      type: 'user',
      uuid: id,
      message: {
        role: 'user',
        content: images.length
          ? [
              ...images.map((image) => ({
                type: 'image' as const,
                source: { type: 'base64' as const, media_type: image.mediaType as ImageMediaType, data: image.data },
              })),
              ...(text ? [{ type: 'text' as const, text }] : []),
            ]
          : text,
      },
      parent_tool_use_id: null,
    })
  }

  async changeSettings(settings: SessionSettings): Promise<void> {
    const query = await this.started
    if (!query) return
    if ('model' in settings) await query.setModel(settings.model ?? undefined)
    if ('effort' in settings) await query.applyFlagSettings({ effortLevel: (settings.effort as EffortLevel) ?? null })
    if (settings.permissionMode) await query.setPermissionMode(settings.permissionMode as PermissionMode)
  }

  async stopTask(taskId: string): Promise<void> {
    await (await this.started)?.stopTask(taskId)
  }

  async interrupt(): Promise<void> {
    // Only a running turn ends with a result to clear the flag; otherwise it would hide the next turn's error.
    if (this.working) this.interrupted = true
    await this.query?.interrupt()
  }

  respond(requestId: string, response: RequestResponse): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    if (pending.toolName === exitPlanMode && response.kind === 'permission' && planModes[response.optionId]) {
      void this.approvePlan(requestId, pending, response)
      return
    }
    const result = toPermissionResult(pending, response)
    // Turning a plan down stops the turn, which Claude Code reports as a failed result.
    if (result.behavior === 'deny' && result.interrupt) this.interrupted = true
    this.settle(requestId, pending, result)
  }

  /**
   * Claude Code saves the plan it's given back over the plan's file, so the
   * plan it asked about would undo any edit the user has made to the file since.
   */
  private async approvePlan(requestId: string, pending: Pending, response: RequestResponse): Promise<void> {
    const { plan, planFilePath } = pending.toolInput
    const saved = typeof planFilePath === 'string' ? await readFile(planFilePath, 'utf8').catch(() => undefined) : undefined
    const toolInput = saved === undefined || saved === plan ? pending.toolInput : { ...pending.toolInput, plan: saved }
    if (toolInput !== pending.toolInput) this.emit(upsert(planItem(pending.toolUseId, toolInput)))
    this.settle(requestId, pending, toPermissionResult({ ...pending, toolInput }, response))
  }

  /** A side question reads the conversation's cached prefix without adding to the conversation. */
  async rewarm(): Promise<void> {
    const query = await this.started
    if (!query) throw new Error('Claude Code has stopped.')
    await (query as Query & SideQuestions).askSideQuestion('Reply with "Ready" only.')
    for (const event of this.transcript.cacheUsed(Date.now())) this.emit(event)
  }

  close(): void {
    // Closed by the session, which no longer wants its events.
    this.end()
  }

  private async run(): Promise<void> {
    try {
      // Resume only once Claude Code has a transcript: a first run can fail
      // before writing one, and resuming an id it has never seen fails forever.
      const history = await getSessionMessages(this.options.agentSessionId, { dir: this.options.cwd }).catch(() => [])
      if (this.ended) return
      // Replaces Claude Code's environment rather than adding to it.
      const env = this.provider ? { ...process.env, ...this.provider.env() } : undefined
      const { model, effort, permissionMode } = this.options.settings
      this.query = query({
        prompt: this.input,
        options: {
          cwd: this.options.cwd,
          ...(history.length > 0
            ? { resume: this.options.agentSessionId }
            : { sessionId: this.options.agentSessionId }),
          includePartialMessages: true,
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          settingSources,
          model: model ?? undefined,
          effort: (effort ?? undefined) as EffortLevel | undefined,
          permissionMode: (permissionMode ?? undefined) as PermissionMode | undefined,
          // Without summaries, recent models return thinking blocks with no text.
          thinking: { type: 'adaptive', display: 'summarized' },
          promptSuggestions: true,
          canUseTool: this.canUseTool,
          pathToClaudeCodeExecutable: claudeCodePath(),
          ...(env ? { env } : {}),
          ...(this.options.ide ? ideOptions(this.options.ide) : {}),
        },
      })
      this.markStarted(this.query)
      void this.refreshUsage()
      for await (const message of this.query) {
        // A message that arrives after a turn's last tool round becomes a turn of its own after the result.
        if (activityTypes.has(message.type)) this.setWorking(true)
        if (isApiError(message as Message)) this.errorShown = true
        for (const event of this.transcript.map(message)) this.emit(event)
        if (message.type === 'result') this.endTurn(message)
      }
      this.fail('Claude Code exited.')
    } catch (error) {
      this.fail(errorMessage(error))
    }
  }

  private fail(error: string): void {
    if (this.ended) return
    for (const [id, pending] of this.pending) {
      this.settle(id, pending, { behavior: 'deny', message: 'Claude Code stopped.' })
    }
    // Background tasks die with Claude Code.
    this.emit({ type: 'tasksChanged', tasks: [] })
    this.emit({ type: 'statusChanged', status: 'errored', error })
    this.end()
  }

  private end(): void {
    if (this.ended) return
    this.ended = true
    this.markStarted(this.query)
    for (const [id, pending] of this.pending) {
      this.settle(id, pending, { behavior: 'deny', message: 'The session was closed.' })
    }
    this.input.end()
    this.query?.close()
  }

  private emit(event: AgentEvent): void {
    if (!this.ended) this.output(event)
  }

  private setWorking(working: boolean): void {
    if (this.working === working) return
    this.working = working
    this.emit({ type: 'statusChanged', status: working ? 'working' : 'idle' })
  }

  private endTurn(result: Extract<SDKMessage, { type: 'result' }>): void {
    // An interrupted turn ends with an error result, but the transcript already shows the interruption.
    // A failed request's result repeats the error the transcript already shows.
    if (!this.interrupted && !this.errorShown) {
      if (result.subtype !== 'success') {
        this.emit(notice('error', result.errors.join('\n') || result.subtype))
      } else if (result.is_error) {
        this.emit(notice('error', result.result))
      }
    }
    this.interrupted = false
    this.errorShown = false
    this.setWorking(false)
    void this.refreshUsage()
    void this.refreshTitle(result.session_id)
  }

  /**
   * Claude Code names the session from its first prompt, and renames it later,
   * but only in the transcript, not the stream.
   */
  private async refreshTitle(sessionId: string): Promise<void> {
    try {
      // The user's `/rename` if there is one, else Claude Code's title.
      const title = (await getSessionInfo(sessionId, { dir: this.options.cwd }))?.customTitle
      if (title) this.emit({ type: 'titleChanged', title })
    } catch {
      // The session keeps the title it has.
    }
  }

  /**
   * One refresh at a time, and at most one more waiting behind it, so one asked
   * for during another (as a turn ends) still reads what came after.
   */
  async refreshUsage(): Promise<void> {
    if (!(await this.started)) return
    this.nextRefresh ??= (async () => {
      await this.refreshing
      this.nextRefresh = undefined
      this.refreshing = Promise.all([this.refreshContext(), this.refreshLimits()]).then(() => {})
      await this.refreshing
    })()
    await this.nextRefresh
  }

  private async refreshContext(): Promise<void> {
    try {
      const context = await this.query!.getContextUsage({ detail: 'summary' })
      for (const event of this.transcript.mapContextUsage(context)) this.emit(event)
    } catch {
      // The breakdown is a nicety; the indicator still has the total without it.
    }
  }

  private async refreshLimits(): Promise<void> {
    // The limits are the Claude plan's, which a provider's sessions don't use.
    if (this.provider) return
    try {
      // Experimental, so may change shape or vanish with a Claude Code update.
      const usage = await this.query!.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
      this.emit({ type: 'limitsChanged', limits: planLimits(usage) })
    } catch {
      // Older or pinned Claude Code versions lack it.
    }
  }

  private canUseTool: CanUseTool = (toolName, toolInput, { signal, suggestions, toolUseID, title }) =>
    new Promise((resolve) => {
      const id = randomUUID()
      // Claude Code adds the plan to the input only now, so the transcript may not have it yet.
      if (toolName === exitPlanMode) this.emit(upsert(planItem(toolUseID, toolInput)))
      const request: PendingRequest =
        toolName === 'AskUserQuestion'
          ? { kind: 'question', id, questions: toolInput.questions as Question[] }
          : toolName === exitPlanMode
            ? { kind: 'permission', id, itemId: toolUseID, title: 'Approve the plan?', view: null, options: planOptions }
            : {
              kind: 'permission',
              id,
              itemId: toolUseID,
              title: title ?? `Allow ${toolName}?`,
              view: toolView(toolName, toolInput, this.options.cwd),
              options: [
                { id: 'allow', label: 'Allow', kind: 'allowOnce' },
                ...(suggestions?.length
                  ? [{ id: 'always', label: 'Always allow', kind: 'allowAlways' as const }]
                  : []),
                { id: 'deny', label: 'Deny', kind: 'deny' },
              ],
            }
      const pending = { toolName, toolInput, toolUseId: toolUseID, suggestions, resolve }
      this.pending.set(id, pending)
      this.emit({ type: 'requestAdded', request })
      signal.addEventListener(
        'abort',
        () => this.settle(id, pending, { behavior: 'deny', message: 'Cancelled.' }),
        { once: true },
      )
    })

  private settle(id: string, pending: Pending, result: PermissionResult): void {
    if (!this.pending.delete(id)) return
    this.emit({ type: 'requestResolved', requestId: id })
    pending.resolve(result)
  }
}

const activityTypes = new Set(['assistant', 'user', 'stream_event'])

// As the Claude Code VS Code extension offers them: approving a plan also chooses the mode to build it in.
const planModes: Record<string, PermissionMode> = { auto: 'auto', default: 'default' }
const planOptions: PermissionOption[] = [
  { id: 'auto', label: 'Yes, and use auto mode', kind: 'allowOnce' },
  { id: 'default', label: 'Yes, and approve edits manually', kind: 'allowOnce' },
  { id: 'deny', label: 'No, keep planning', kind: 'deny' },
]

function toPermissionResult(pending: Pending, response: RequestResponse): PermissionResult {
  if (response.kind === 'question') {
    return response.answers
      ? { behavior: 'allow', updatedInput: { ...pending.toolInput, answers: response.answers } }
      : { behavior: 'deny', message: 'The user dismissed the question without answering.' }
  }
  if (pending.toolName === exitPlanMode) {
    const mode = planModes[response.optionId]
    // Approving without a mode leaves Claude Code in its default mode, asking before every edit.
    return mode
      ? {
          behavior: 'allow',
          updatedInput: pending.toolInput,
          updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }],
        }
      : { behavior: 'deny', message: 'User chose to stay in plan mode and continue planning', interrupt: true }
  }
  switch (response.optionId) {
    case 'allow':
      return { behavior: 'allow', updatedInput: pending.toolInput }
    case 'always':
      return {
        behavior: 'allow',
        updatedInput: pending.toolInput,
        updatedPermissions: pending.suggestions,
      }
    default:
      return { behavior: 'deny', message: 'The user denied this.' }
  }
}

type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function planLimits(usage: SDKControlGetUsageResponse): PlanLimit[] {
  const windows = usage.rate_limits ?? {}
  const limits: PlanLimit[] = []
  for (const [key, label] of [['five_hour', 'Current session'], ['seven_day', 'Weekly']] as const) {
    const window = windows[key]
    if (window?.utilization == null) continue
    limits.push({ label, usedPercent: window.utilization, resetsAt: window.resets_at ? Date.parse(window.resets_at) : null })
  }
  return limits
}
