export type Project = {
  id: string
  path: string
  name: string
  isOpen: boolean
  lastActiveAt: number
}

export type AppState = {
  projects: Project[]
  activeProjectId: string | null
}

import type {
  AgentKind,
  OpenedSession,
  PastSession,
  RequestResponse,
  SessionEvent,
  SessionPointer,
  SessionSettings,
  SessionSummary,
  SessionTarget,
  SettingChoices,
  SlashCommand,
  UserInput,
} from './agent'
import type { DirectoryEntry, FileContent, FilesChanged, WriteResult } from './files'
import type {
  GitBlame,
  GitBranch,
  GitCommitDetail,
  GitDiff,
  GitDiffRequest,
  GitHistory,
  GitSummary,
} from './git'
import type { ProcessInfo, ProcessSpec } from './process'
import type { PushSubscription, RemoteAccess } from './remote'
import type { ScreenOutput, ScreenSize, ScreenSnapshot } from './screen'
import type { SearchResults, TextQuery } from './search'
import type { Connection, ProjectConnections, StatementResult } from './sql'

/**
 * Everything a client can ask of the main process, over the WebSocket
 * protocol in `api-client.ts`. Values must come through JSON unchanged.
 */
export type Api = {
  getState(): Promise<AppState>
  /** Adds the directory as a project if it isn't one already, then activates it. */
  openProject(path: string): Promise<AppState>
  /** Makes a new directory, whose parent must exist, then opens it as a project. */
  createProject(path: string): Promise<AppState>
  activateProject(id: string): Promise<AppState>
  /** Releases the project's runtime but keeps its layout for reopening. */
  closeProject(id: string): Promise<AppState>
  /** Closes the project and forgets its layout. */
  removeProject(id: string): Promise<AppState>
  loadLayout(projectId: string): Promise<unknown>
  saveLayout(projectId: string, layout: unknown): Promise<void>
  /** Directories matching a partially typed path, for completion in the projects menu. */
  completeDirectory(partialPath: string): Promise<string[]>
  /** For showing paths under it with `~`. */
  homeDirectory(): Promise<string>

  listPastSessions(projectId: string): Promise<PastSession[]>
  createSession(projectId: string, agent: AgentKind): Promise<SessionPointer>
  /** Loads the session if needed and subscribes to its `sessionEvent`s. */
  openSession(projectId: string, session: SessionPointer): Promise<OpenedSession>
  closeSessionView(session: SessionPointer): Promise<void>
  /** Starts or resumes the agent if it isn't running. During a turn the message is queued. */
  sendMessage(session: SessionPointer, input: UserInput): Promise<void>
  /** Queues the message until `sendAt`, in epoch milliseconds. */
  scheduleMessage(session: SessionPointer, input: UserInput, sendAt: number): Promise<void>
  /**
   * Sends `text` in place of a past message of the user's, in a new session
   * branched from just before it. Clients showing this one follow the move.
   */
  editMessage(session: SessionPointer, itemId: string, input: UserInput): Promise<void>
  /**
   * Starts a new session whose draft hands off from this one: the user's
   * messages and the agent's final reply. Clients showing this one follow the move.
   */
  continueInNewSession(session: SessionPointer): Promise<void>
  editQueuedMessage(session: SessionPointer, id: string, text: string): Promise<void>
  cancelQueuedMessage(session: SessionPointer, id: string): Promise<void>
  /** While held, as when the user is editing it, the message isn't sent even if the turn ends. */
  setQueuedMessageHeld(session: SessionPointer, id: string, held: boolean): Promise<void>
  interrupt(session: SessionPointer): Promise<void>
  getSettingChoices(projectId: string, agent: AgentKind): Promise<SettingChoices>
  listCommands(projectId: string, agent: AgentKind): Promise<SlashCommand[]>
  /** Only the settings given change; `null` goes back to the agent's default. */
  /** As the default for new sessions too, if `asDefault`. */
  changeSessionSettings(session: SessionPointer, settings: SessionSettings, asDefault: boolean): Promise<void>
  stopTask(session: SessionPointer, taskId: string): Promise<void>
  /** Starts the session's agent if it isn't running, to ask how full the context is and how much of the plan is used. */
  refreshUsage(session: SessionPointer): Promise<void>
  /** Sends a minimal turn to refresh the prompt cache, preserving the draft. */
  rewarmSession(session: SessionPointer): Promise<void>
  respond(session: SessionPointer, requestId: string, response: RequestResponse): Promise<void>
  saveDraft(session: SessionPointer, draft: string): Promise<void>
  /** Whether the user can currently see the session, which marks its turns as read. */
  setSessionVisible(session: SessionPointer, visible: boolean): Promise<void>
  /** Stops the agent; the session stays available to resume. */
  closeSession(session: SessionPointer): Promise<void>

  listDirectory(projectId: string, path: string): Promise<DirectoryEntry[]>
  readFile(projectId: string, path: string): Promise<FileContent>
  /** Overwrites the file; `missing` if it no longer exists, since saving never creates files. */
  writeFile(projectId: string, path: string, text: string, expected?: string): Promise<WriteResult>
  /** Creates an empty file and any directories it needs; fails if it exists. */
  createFile(projectId: string, path: string): Promise<void>
  /** Creates a directory and any parents it needs; fails if it exists. */
  createDirectory(projectId: string, path: string): Promise<void>
  /** Creates an empty file in `.scratch/`, named for the time, and returns its path. */
  createScratchFile(projectId: string, extension: string): Promise<string>
  /** Moves a file or directory, and the SQL connections of the files it moves; fails if the target exists. */
  renameFile(projectId: string, from: string, to: string): Promise<void>
  /** Moves a file or directory to the trash. */
  deleteFile(projectId: string, path: string): Promise<void>
  /** Every file in the project that git doesn't ignore, as relative paths. */
  listProjectFiles(projectId: string): Promise<string[]>
  /** Forgets the project's file list, in case the watcher missed a change. */
  forgetFileList(projectId: string): Promise<void>
  /** A file's path as the project's tree names it, if it's in the project however `path` reaches it; else `path`. */
  projectFilePath(projectId: string, path: string): Promise<string>
  /** Searches those files' text; `null` if a later search from the same client replaced it. */
  searchProject(projectId: string, query: TextQuery): Promise<SearchResults | null>

  /** Starts the terminal's shell if needed and sends its `screenOutput` until detached. */
  attachTerminal(projectId: string, terminalId: string, size: ScreenSize): Promise<ScreenSnapshot>
  /** Stops the shell and discards the terminal's saved scrollback. */
  closeTerminal(projectId: string, terminalId: string): Promise<void>

  /** Every project's processes. */
  listProcesses(): Promise<ProcessInfo[]>
  /** Returns the running instance rather than starting another. */
  startProcess(projectId: string, spec: ProcessSpec): Promise<ProcessInfo>
  stopProcess(projectId: string, processId: string): Promise<void>
  restartProcess(projectId: string, processId: string): Promise<void>
  /** Forgets a process that has ended. */
  removeProcess(projectId: string, processId: string): Promise<void>
  /** Sends the process's `screenOutput` until detached. */
  attachProcess(projectId: string, processId: string, size: ScreenSize): Promise<ScreenSnapshot>

  /** For a terminal's or process's screen, by its id. */
  detachScreen(screenId: string): Promise<void>
  writeScreen(screenId: string, data: string): Promise<void>
  resizeScreen(screenId: string, size: ScreenSize): Promise<void>

  /** `null` if the project isn't in a git repository. */
  getGitSummary(projectId: string): Promise<GitSummary | null>
  getGitDiff(projectId: string, request: GitDiffRequest): Promise<GitDiff>
  /** `null` if the project isn't in a git repository. */
  getGitHistory(projectId: string): Promise<GitHistory | null>
  getGitCommit(projectId: string, hash: string): Promise<GitCommitDetail>
  /** Blames `text`, the file as the editor has it, so lines match while it's being edited. */
  getGitBlame(projectId: string, path: string, text: string): Promise<GitBlame | null>
  /** The file as last committed: empty if only added, `null` if untracked or not text. */
  getGitHeadText(projectId: string, path: string): Promise<string | null>
  switchGitBranch(projectId: string, branch: Pick<GitBranch, 'kind' | 'name'>): Promise<void>
  /** Discards a file's changes, staged or not; `trashed` if it was never committed, so it went to the trash. */
  revertGitChanges(projectId: string, path: string): Promise<'restored' | 'trashed'>
  pullGit(projectId: string): Promise<void>
  pushGit(projectId: string): Promise<void>

  listConnections(projectId: string): Promise<ProjectConnections>
  /**
   * Adds the connection, or replaces the one with its id, closing it if open.
   * A password in a Postgres URL is moved to `~/.pgpass` rather than saved.
   */
  saveConnection(projectId: string, connection: Connection): Promise<ProjectConnections>
  deleteConnection(projectId: string, connectionId: string): Promise<ProjectConnections>
  setFileConnection(projectId: string, path: string, connectionId: string): Promise<ProjectConnections>
  /** Runs the statements in order on the connection, stopping after the first error. */
  runSql(projectId: string, connectionId: string, runId: string, statements: string[]): Promise<StatementResult[]>
  cancelSql(runId: string): Promise<void>

  getRemoteAccess(): Promise<RemoteAccess>
  /** Turning it off, or changing the port, disconnects every paired device. */
  changeRemoteAccess(settings: Pick<RemoteAccess, 'enabled' | 'port'>): Promise<RemoteAccess>
  /** Shows a new pairing code, replacing any other. */
  startPairing(): Promise<RemoteAccess>
  revokeDevice(deviceId: string): Promise<RemoteAccess>
  /** Runs `tailscale serve` for the listener. */
  publishRemoteAccess(): Promise<RemoteAccess>
  /** For a paired device: the public key its push subscription must be made with. */
  getPushKey(): Promise<string>
  /** For a paired device: where to send its notifications. */
  setPushSubscription(subscription: PushSubscription): Promise<void>
}

// A record rather than an array so the compiler rejects a missing or misspelt method.
const apiMethodSet: Record<keyof Api, true> = {
  getState: true,
  openProject: true,
  createProject: true,
  activateProject: true,
  closeProject: true,
  removeProject: true,
  loadLayout: true,
  saveLayout: true,
  completeDirectory: true,
  homeDirectory: true,
  listPastSessions: true,
  createSession: true,
  openSession: true,
  closeSessionView: true,
  sendMessage: true,
  scheduleMessage: true,
  editMessage: true,
  continueInNewSession: true,
  editQueuedMessage: true,
  cancelQueuedMessage: true,
  setQueuedMessageHeld: true,
  interrupt: true,
  getSettingChoices: true,
  listCommands: true,
  changeSessionSettings: true,
  stopTask: true,
  refreshUsage: true,
  rewarmSession: true,
  respond: true,
  saveDraft: true,
  setSessionVisible: true,
  closeSession: true,
  listDirectory: true,
  readFile: true,
  writeFile: true,
  createFile: true,
  createDirectory: true,
  createScratchFile: true,
  renameFile: true,
  deleteFile: true,
  listProjectFiles: true,
  forgetFileList: true,
  projectFilePath: true,
  searchProject: true,
  attachTerminal: true,
  closeTerminal: true,
  listProcesses: true,
  startProcess: true,
  stopProcess: true,
  restartProcess: true,
  removeProcess: true,
  attachProcess: true,
  detachScreen: true,
  writeScreen: true,
  resizeScreen: true,
  getGitSummary: true,
  getGitDiff: true,
  getGitHistory: true,
  getGitCommit: true,
  getGitBlame: true,
  getGitHeadText: true,
  switchGitBranch: true,
  revertGitChanges: true,
  pullGit: true,
  pushGit: true,
  listConnections: true,
  saveConnection: true,
  deleteConnection: true,
  setFileConnection: true,
  runSql: true,
  cancelSql: true,
  getRemoteAccess: true,
  changeRemoteAccess: true,
  startPairing: true,
  revokeDevice: true,
  publishRemoteAccess: true,
  getPushKey: true,
  setPushSubscription: true,
}

export const apiMethods = Object.keys(apiMethodSet) as (keyof Api)[]

/** Everything the main process pushes to clients. */
export type Events = {
  sessionsChanged: SessionSummary[]
  sessionEvent: SessionEvent
  /** Another client closed the session, as by closing its tab, so its views close too. */
  sessionClosed: SessionPointer
  /** Only for projects that are some client's active one, which are the only ones watched. */
  filesChanged: FilesChanged
  /** Terminals and processes, keyed by terminal or process id. */
  screenOutput: ScreenOutput
  /** A program in a terminal, usually the `escritoire` command, asked for a file to be opened. `path` is absolute. */
  openFile: { projectId: string; path: string }
  /** As `openFile`, for a folder, which opens as a project. `path` is absolute. */
  openFolder: { path: string }
  /** A program in a terminal started a process, and its tab should be shown. */
  openProcess: ProcessInfo
  /** Every project's processes, whenever one changes. */
  processesChanged: ProcessInfo[]
  /** A watched project's files or git state may have changed: a hint to ask again. */
  gitChanged: { projectId: string }
  /** The projects, or this client's active one, changed because of another client. */
  stateChanged: AppState
  remoteAccessChanged: RemoteAccess
  /** The user clicked a notification about the session: show it. Desktop only. */
  focusSession: SessionTarget
}

const eventNameSet: Record<keyof Events, true> = {
  sessionsChanged: true,
  sessionEvent: true,
  sessionClosed: true,
  filesChanged: true,
  screenOutput: true,
  openFile: true,
  openFolder: true,
  openProcess: true,
  processesChanged: true,
  gitChanged: true,
  stateChanged: true,
  remoteAccessChanged: true,
  focusSession: true,
}

export const eventNames = Object.keys(eventNameSet) as (keyof Events)[]

export type EventSubscriber = <K extends keyof Events>(
  name: K,
  listener: (payload: Events[K]) => void,
) => () => void
