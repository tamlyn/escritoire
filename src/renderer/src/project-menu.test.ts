import { describe, expect, it } from 'vitest'
import type { Attention, SessionStatus, SessionSummary } from '../../shared/agent'
import type { AppState, Project } from '../../shared/api'
import { menuProjects, tiledProjects, tildePath, tileStatus } from './project-menu'

function project(name: string, lastActiveAt: number, isOpen = true): Project {
  return { id: name, path: `/p/${name}`, name, isOpen, lastActiveAt }
}

function session(projectId: string, title: string, status: SessionStatus, attention: Attention): SessionSummary {
  return { agent: 'claude', agentSessionId: title, projectId, title, status, attention }
}

describe('menuProjects', () => {
  it('lists the current project first, then open ones by recency, then the rest', () => {
    const state: AppState = {
      projects: [project('a', 3), project('b', 1), project('c', 2, false), project('d', 4, false)],
      activeProjectId: 'b',
    }
    const { open, recent } = menuProjects(state, [])
    expect(open.map((p) => p.project.name)).toEqual(['b', 'a'])
    expect(recent.map((p) => p.name)).toEqual(['d', 'c'])
  })

  it('orders sessions most pressing first, and keeps a closed project with unread sessions with the open ones', () => {
    const state: AppState = { projects: [project('a', 2), project('b', 1, false)], activeProjectId: 'a' }
    const summaries = [
      session('a', 'read', 'idle', null),
      session('a', 'working', 'working', null),
      session('b', 'finished', 'idle', 'unread'),
      session('b', 'seen', 'idle', null),
      session('a', 'unread', 'idle', 'unread'),
      session('a', 'waiting', 'working', 'waiting'),
    ]
    const { open, recent } = menuProjects(state, summaries)
    expect(open.map((p) => [p.project.name, p.sessions.map((s) => s.title)])).toEqual([
      ['a', ['waiting', 'unread', 'working', 'read']],
      ['b', ['finished']],
    ])
    expect(recent).toEqual([])
  })
})

describe('tiledProjects', () => {
  const width = () => 100

  it('keeps open projects in the order they were opened', () => {
    const state: AppState = { projects: [project('a', 1), project('b', 3), project('c', 2, false), project('d', 2)], activeProjectId: 'b' }
    expect(tiledProjects(state, width, 1000, 2).map((p) => p.name)).toEqual(['a', 'b', 'd'])
  })

  it('drops the least recently active when they don\'t fit, never the current one', () => {
    const state: AppState = { projects: [project('a', 4), project('b', 1), project('c', 3), project('d', 2)], activeProjectId: 'b' }
    expect(tiledProjects(state, width, 304, 2).map((p) => p.name)).toEqual(['a', 'b', 'c'])
    expect(tiledProjects(state, width, 303, 2).map((p) => p.name)).toEqual(['a', 'b'])
    expect(tiledProjects(state, width, 10, 2).map((p) => p.name)).toEqual(['b'])
  })
})

describe('tileStatus', () => {
  it('says the most pressing thing', () => {
    expect(tileStatus({ waiting: 1, unread: 1, working: 1, running: 0, failed: 0 })).toBe('waiting')
    expect(tileStatus({ waiting: 0, unread: 1, working: 1, running: 0, failed: 0 })).toBe('unread')
    expect(tileStatus({ waiting: 0, unread: 0, working: 1, running: 2, failed: 0 })).toBe('working')
    expect(tileStatus({ waiting: 0, unread: 0, working: 0, running: 2, failed: 1 })).toBe(null)
    expect(tileStatus(undefined)).toBe(null)
  })
})

describe('tildePath', () => {
  it('shortens paths in the home directory', () => {
    expect(tildePath('/Users/me/projects/a', '/Users/me')).toBe('~/projects/a')
    expect(tildePath('/Users/me', '/Users/me')).toBe('~')
    expect(tildePath('/Users/meg/a', '/Users/me')).toBe('/Users/meg/a')
  })
})
