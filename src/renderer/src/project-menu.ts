import type { SessionSummary } from '../../shared/agent'
import type { AppState, Project } from '../../shared/api'
import type { ProjectActivity } from './project-activity'

export type ProjectSessions = { project: Project; sessions: SessionSummary[] }

/**
 * The projects menu: open projects with their sessions, and closed ones with
 * any sessions that need the user, the current one first, then by recency; and
 * the other projects, by recency, without sessions.
 */
export function menuProjects(state: AppState, summaries: SessionSummary[]): { open: ProjectSessions[]; recent: Project[] } {
  const byRecency = [...state.projects].sort((a, b) =>
    Number(b.id === state.activeProjectId) - Number(a.id === state.activeProjectId) || b.lastActiveAt - a.lastActiveAt)
  const open: ProjectSessions[] = []
  const recent: Project[] = []
  for (const project of byRecency) {
    const sessions = summaries
      .filter((s) => s.projectId === project.id && (project.isOpen || s.attention !== null))
      .sort((a, b) => sessionRank(a) - sessionRank(b))
    if (project.isOpen || sessions.length > 0) open.push({ project, sessions })
    else recent.push(project)
  }
  return { open, recent }
}

/** Most pressing first: waiting, unread, working, then the rest. */
function sessionRank(session: SessionSummary): number {
  if (session.attention === 'waiting') return 0
  if (session.attention === 'unread') return 1
  return session.status === 'working' ? 2 : 3
}

/**
 * The open projects that get a tile: as many as fit in `available`, dropping
 * the least recently active (never the current one). They stay in the order
 * they were first opened, so a tile doesn't move as the user switches.
 */
export function tiledProjects(state: AppState, widthOf: (project: Project) => number, available: number, gap: number): Project[] {
  const open = state.projects.filter((p) => p.isOpen)
  const byRecency = [...open].sort((a, b) =>
    Number(b.id === state.activeProjectId) - Number(a.id === state.activeProjectId) || b.lastActiveAt - a.lastActiveAt)
  const tiled = new Set<string>()
  let used = 0
  for (const project of byRecency) {
    const width = widthOf(project) + (tiled.size > 0 ? gap : 0)
    if (tiled.size > 0 && used + width > available) break
    tiled.add(project.id)
    used += width
  }
  return open.filter((p) => tiled.has(p.id))
}

export type TileStatus = 'waiting' | 'unread' | 'working'

/** The one thing a tile says about its project: its most pressing session. */
export function tileStatus(activity: ProjectActivity | undefined): TileStatus | null {
  if (activity?.waiting) return 'waiting'
  if (activity?.unread) return 'unread'
  if (activity?.working) return 'working'
  return null
}

/** The path with the home directory as `~`. */
export function tildePath(path: string, home: string): string {
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}
