import type {
  AgentEvent,
  AgentKind,
  ContextUsage,
  PastSession,
  RequestResponse,
  SessionSettings,
  SessionView,
  SettingChoices,
  SlashCommand,
  UserInput,
} from '../../shared/agent'
import type { IdeServerConnection } from '../ide-server'

export interface AgentAdapter {
  kind: AgentKind
  closeSession?(id: string): void
  dispose?(): void
  /** Returns the agent's id for a session that has not started yet. */
  createSession(cwd: string, ide?: IdeServerConnection): Promise<string>
  /**
   * Returns a new session whose transcript is this one's up to, but not
   * including, the user message `itemId`. The original is left as it was.
   */
  forkSession(cwd: string, agentSessionId: string, itemId: string, ide?: IdeServerConnection): Promise<string>
  listSessions(cwd: string): Promise<PastSession[]>
  /** Empty if the session has no transcript yet. */
  loadHistory(agentSessionId: string, cwd: string): Promise<History>
  settingChoices(cwd: string): Promise<SettingChoices>
  listCommands(cwd: string): Promise<SlashCommand[]>
  start(options: StartOptions, emit: (event: AgentEvent) => void): AgentRun
}

export type History = Pick<SessionView, 'items' | 'usage'> & { settings?: SessionSettings }

/** The run continues the session's transcript if the agent has one. */
export type StartOptions = {
  cwd: string
  agentSessionId: string
  settings: SessionSettings
  /** The IDE's MCP server for this project, offered to the agent. */
  ide?: IdeServerConnection
  /** The usage the session's history left off with, for the run to carry on from. */
  usage?: ContextUsage
}

/** Sent as a turn by agents that can't ask a side question; the hand-off leaves it out. */
export const rewarmPrompt = 'Rewarm the prompt cache. Reply only with "Ready". Do not use tools or take any other action.'

/**
 * A running agent process. A run that fails or exits emits `errored` and then
 * nothing more; a closed run emits nothing.
 */
export interface AgentRun {
  /**
   * Whether a message sent while one of the agent's tools runs joins the turn
   * when the tool finishes. If so, the session manager hands queued messages
   * over then, rather than holding them until the turn ends.
   */
  readonly takesMessagesMidTurn: boolean
  /**
   * The session manager holds messages until a turn ends (or, for an agent
   * that takes them mid-turn, until a tool runs), but the agent may start a
   * turn of its own (when a background task finishes, say), so a message
   * arriving during one is queued for the agent to pick up.
   */
  send(input: UserInput): void
  interrupt(): Promise<void>
  respond(requestId: string, response: RequestResponse): void
  /** Applies from the next request; only the settings given change. */
  changeSettings(settings: SessionSettings): Promise<void>
  stopTask(taskId: string): Promise<void>
  /** Asks the agent again how full the context is and how much of the plan is used, where it can say. */
  refreshUsage(): Promise<void>
  /** Makes a minimal request on the conversation so far, extending its prompt cache's lifetime. */
  rewarm(): Promise<void>
  close(): void
}
