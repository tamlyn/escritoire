import type { OpenedSession, SessionPointer } from '../shared/agent'
import type { AppState, Events } from '../shared/api'
import type { SendEvent } from './api-server'

/** The sessions clients view, which hear only what all the clients add up to. */
export type SessionHost = {
  openSession(projectId: string, pointer: SessionPointer): Promise<OpenedSession>
  /** Whether a client whose user is present can see the session, which marks its turns read. */
  setVisible(pointer: SessionPointer, visible: boolean): void
  /** Whether any client is editing the queued message, which keeps it from being sent. */
  setQueuedMessageHeld(pointer: SessionPointer, id: string, held: boolean): void
  /** The user closed the session, for every client. */
  closeSession(pointer: SessionPointer): void
}

export type ClientsDeps = {
  /** The project a new client starts in. */
  lastActiveProject: () => string | null
  isProjectOpen: (projectId: string) => boolean
  sessions: SessionHost
  /** The projects that are some client's active one, which are the ones watched. */
  watch: (projectIds: string[]) => void
}

/** With the queued messages this client is editing, by message id. */
type SessionView = { pointer: SessionPointer; visible: boolean; held: Set<string> }

/** One connection: the desktop window or a paired browser, later perhaps another computer. */
export type Client = {
  readonly send: SendEvent
  /** The desktop's presence comes from the system; other clients report their own visibility. */
  readonly desktop: boolean
  /** The paired device this connection belongs to; `null` for the desktop. */
  readonly deviceId: string | null
  activeProjectId: string | null
  present: boolean
  /** By agent session id. */
  readonly sessions: Map<string, SessionView>
}

/**
 * What each connected client has open, and what main's services see of them
 * all together: a session is visible if any present client shows it, a queued
 * message held while any client edits it. Events go only to clients that want
 * them. A client's state is released when it disconnects. Screens keep their
 * own clients (`Screens`).
 */
export class Clients {
  private readonly clients = new Set<Client>()
  private present = true

  constructor(private readonly deps: ClientsDeps) {}

  /** `activeProjectId` is where a reconnecting client was, which doesn't count as activating it. */
  connect(
    send: SendEvent,
    { deviceId = null, activeProjectId = null }: { deviceId?: string | null; activeProjectId?: string | null },
  ): Client {
    const desktop = deviceId === null
    const client: Client = {
      send,
      desktop,
      deviceId,
      activeProjectId: activeProjectId !== null && this.deps.isProjectOpen(activeProjectId) ? activeProjectId : this.deps.lastActiveProject(),
      present: desktop ? this.present : true,
      sessions: new Map(),
    }
    this.clients.add(client)
    this.updateWatches()
    return client
  }

  disconnect(client: Client): void {
    if (!this.clients.delete(client)) return
    for (const view of client.sessions.values()) this.release(view)
    this.updateWatches()
  }

  /** Sends session events only to the clients showing them. */
  readonly send: SendEvent = (name, payload) => {
    for (const client of this.clients) if (wants(client, name, payload)) client.send(name, payload)
  }

  /** Tells the other clients about something this one did, which it already knows. */
  sendToOthers<K extends keyof Events>(sender: Client, name: K, payload: Events[K]): void {
    for (const client of this.clients) if (client !== sender && wants(client, name, payload)) client.send(name, payload)
  }

  /** The app's state as this client sees it. */
  state(client: Client, app: AppState): AppState {
    return { ...app, activeProjectId: client.activeProjectId }
  }

  /** Makes the app's active project this client's, as after it opens or activates one. */
  activate(client: Client, app: AppState): AppState {
    client.activeProjectId = app.activeProjectId
    return this.projectsChanged(app, client)
  }

  /**
   * Tells every client the projects changed. A client whose active project
   * closed moves to the app's, which is the most recently active open one.
   */
  projectsChanged(app: AppState, caller: Client): AppState {
    for (const client of this.clients) {
      if (!app.projects.some((p) => p.id === client.activeProjectId && p.isOpen)) {
        client.activeProjectId = app.activeProjectId
      }
      if (client !== caller) client.send('stateChanged', this.state(client, app))
    }
    this.updateWatches()
    return this.state(caller, app)
  }

  openSession(client: Client, projectId: string, pointer: SessionPointer): Promise<OpenedSession> {
    // Before opening, so events sent while it loads reach the client.
    if (!client.sessions.has(pointer.agentSessionId)) client.sessions.set(pointer.agentSessionId, { pointer, visible: false, held: new Set() })
    return this.deps.sessions.openSession(projectId, pointer)
  }

  /** This client stops showing the session, which keeps running. */
  closeSessionView(client: Client, pointer: SessionPointer): void {
    const view = client.sessions.get(pointer.agentSessionId)
    if (!view) return
    client.sessions.delete(pointer.agentSessionId)
    this.release(view)
  }

  setSessionVisible(client: Client, pointer: SessionPointer, visible: boolean): void {
    const view = client.sessions.get(pointer.agentSessionId)
    if (!view) return
    view.visible = visible
    this.updateVisibility(pointer)
  }

  setQueuedMessageHeld(client: Client, pointer: SessionPointer, id: string, held: boolean): void {
    const view = client.sessions.get(pointer.agentSessionId)
    if (!view) return
    if (held) view.held.add(id)
    else view.held.delete(id)
    this.updateHeld(pointer, id)
  }

  /** The user closed the session, so it closes for every client. */
  closeSession(client: Client, pointer: SessionPointer): void {
    this.deps.sessions.closeSession(pointer)
    for (const other of this.clients) this.closeSessionView(other, pointer)
    this.sendToOthers(client, 'sessionClosed', pointer)
  }

  get desktopPresent(): boolean {
    return this.present
  }

  /** Whether the device has the session on its screen. */
  deviceShows(deviceId: string, agentSessionId: string): boolean {
    return [...this.clients].some((client) => client.deviceId === deviceId && client.present && client.sessions.get(agentSessionId)?.visible)
  }

  setDesktopPresent(present: boolean): void {
    this.present = present
    for (const client of this.clients) {
      if (!client.desktop || client.present === present) continue
      client.present = present
      for (const { pointer } of client.sessions.values()) this.updateVisibility(pointer)
    }
  }

  private updateVisibility(pointer: SessionPointer): void {
    const visible = [...this.clients].some((client) => client.present && client.sessions.get(pointer.agentSessionId)?.visible)
    this.deps.sessions.setVisible(pointer, visible)
  }

  /** After the view has gone from its client. */
  private release(view: SessionView): void {
    this.updateVisibility(view.pointer)
    for (const id of view.held) this.updateHeld(view.pointer, id)
  }

  private updateHeld(pointer: SessionPointer, id: string): void {
    const held = [...this.clients].some((client) => client.sessions.get(pointer.agentSessionId)?.held.has(id))
    this.deps.sessions.setQueuedMessageHeld(pointer, id, held)
  }

  private updateWatches(): void {
    const projectIds = new Set([...this.clients].map((client) => client.activeProjectId))
    projectIds.delete(null)
    this.deps.watch([...projectIds] as string[])
  }
}

function wants<K extends keyof Events>(client: Client, name: K, payload: Events[K]): boolean {
  if (name === 'sessionEvent') return client.sessions.has((payload as Events['sessionEvent']).agentSessionId)
  // It carries the pairing code.
  if (name === 'remoteAccessChanged') return client.desktop
  // Only the desktop shows notifications.
  if (name === 'focusSession') return client.desktop
  return true
}
