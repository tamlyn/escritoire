import type { AppState } from '../shared/api'
import type { ProjectStore } from './project-store'

/**
 * Something main runs or keeps, for each project (sessions, shells, saved
 * connections), for the app as a whole (servers, watchers), or both.
 */
export type Part = {
  /** Stops what runs for the project and saves what it keeps, for when it opens again. */
  closeProject?(projectId: string): Promise<void>
  /** Stops what runs and deletes what it keeps. Closing it is enough for a part that keeps nothing. */
  removeProject?(projectId: string): Promise<void>
  /** Stops everything as the app quits, saving what it keeps. */
  close?(): Promise<void> | void
}

/** Every part, by its role in the order. */
export type Parts = {
  databases: Part
  /** The clients' API calls under way. */
  apiWork: Part
  sessions: Part
  ideServer: Part
  /** What clients connect through. */
  servers: Part[]
  watchers: Part[]
  terminals: Part
  supervisor: Part
  connections: Part
  projectSearch: Part
}

/**
 * The order main stops things in, both when a project closes and when the app
 * quits. Each stage finishes before the next starts, since each starts work in
 * the ones after it: clients start everything, agents call the IDE server, and
 * the IDE server starts processes. A new part goes in the first stage after
 * everything that can start work in it.
 */
export function stages(parts: Parts): Part[][] {
  return [
    // Closing a database stops its query, which the API call running it would otherwise wait for.
    [parts.databases],
    [parts.apiWork],
    [parts.sessions],
    [parts.ideServer],
    // Clients disconnecting changes what's watched.
    parts.servers,
    [...parts.watchers, parts.terminals, parts.supervisor, parts.connections, parts.projectSearch],
  ]
}

export type Failure = { part: Part; reason: unknown }

/** Closes and removes projects, and quits, across every part, a stage at a time. */
export class Lifecycle {
  constructor(
    private readonly projects: Pick<ProjectStore, 'getProject' | 'closeProject' | 'removeProject'>,
    private readonly stages: Part[][],
  ) {}

  async close(projectId: string): Promise<AppState> {
    this.projects.getProject(projectId)
    logFailures(await this.each((part) => part.closeProject?.(projectId)))
    return this.projects.closeProject(projectId)
  }

  /**
   * Removed even if a part fails: a half-removed project can't safely open
   * again (its sessions are no longer saved), and project ids are never reused,
   * so what's left behind is only unused files.
   */
  async remove(projectId: string): Promise<AppState> {
    // An unknown id would otherwise delete whatever its parts would keep under it.
    this.projects.getProject(projectId)
    logFailures(await this.each((part) => (part.removeProject ?? part.closeProject)?.call(part, projectId)))
    return this.projects.removeProject(projectId)
  }

  /** Stops every part, returning what failed rather than leave the rest running. */
  quit(): Promise<Failure[]> {
    return this.each((part) => part.close?.())
  }

  /** One part failing mustn't stop the others. */
  private async each(action: (part: Part) => Promise<void> | void | undefined): Promise<Failure[]> {
    const failures: Failure[] = []
    for (const stage of this.stages) {
      const results = await Promise.allSettled(stage.map(async (part) => action(part)))
      results.forEach((result, index) => {
        if (result.status === 'rejected') failures.push({ part: stage[index]!, reason: result.reason })
      })
    }
    return failures
  }
}

function logFailures(failures: Failure[]): void {
  for (const { reason } of failures) console.error(reason)
}
