import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState, Project } from '../shared/api'
import { Lifecycle, type Part, type Parts, stages } from './lifecycle'

let calls: string[]
let projects: { getProject: (id: string) => Project; closeProject: (id: string) => Promise<AppState>; removeProject: (id: string) => Promise<AppState> }

const state: AppState = { projects: [], activeProjectId: null }

beforeEach(() => {
  calls = []
  projects = {
    getProject: (id) => {
      if (id !== 'p1') throw new Error(`No project ${id}`)
      return { id, path: '/p1', name: 'p1', isOpen: true, lastActiveAt: 0 }
    },
    closeProject: async (id) => { calls.push(`project close ${id}`); return state },
    removeProject: async (id) => { calls.push(`project remove ${id}`); return state },
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

function resource(name: string, { remove = true, fail = false } = {}): Part {
  const act = (verb: string) => async (id: string) => {
    calls.push(`${name} ${verb} ${id}`)
    if (fail) throw new Error(`${name} failed`)
  }
  return remove ? { closeProject: act('close'), removeProject: act('remove') } : { closeProject: act('close') }
}

it('closes every resource, then the project, even when one fails', async () => {
  const lifecycle = new Lifecycle(projects, [[resource('sessions', { fail: true })], [resource('terminals')]])

  await expect(lifecycle.close('p1')).resolves.toBe(state)

  expect(calls).toEqual(['sessions close p1', 'terminals close p1', 'project close p1'])
})

it('removes every resource, closing those that keep nothing, then the project', async () => {
  const lifecycle = new Lifecycle(projects, [[resource('terminals'), resource('processes', { remove: false }), { removeProject: resource('connections').removeProject }]])

  await lifecycle.remove('p1')

  expect(calls).toEqual(['terminals remove p1', 'processes close p1', 'connections remove p1', 'project remove p1'])
})

it('removes the project even when a resource fails to be removed', async () => {
  const lifecycle = new Lifecycle(projects, [[resource('sessions', { fail: true })], [resource('terminals')]])

  await expect(lifecycle.remove('p1')).resolves.toBe(state)

  expect(calls).toEqual(['sessions remove p1', 'terminals remove p1', 'project remove p1'])
})

it('finishes each stage before starting the next', async () => {
  let finishSessions!: () => void
  const sessions: Part = {
    removeProject: () => new Promise<void>((resolve) => { finishSessions = () => { calls.push('sessions removed'); resolve() } }),
  }
  const lifecycle = new Lifecycle(projects, [[sessions], [resource('processes')]])

  const removing = lifecycle.remove('p1')
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(calls).toEqual([])
  finishSessions()
  await removing

  expect(calls).toEqual(['sessions removed', 'processes remove p1', 'project remove p1'])
})

it('touches nothing for a project it does not know', async () => {
  const lifecycle = new Lifecycle(projects, [[resource('terminals')]])

  await expect(lifecycle.remove('../projects')).rejects.toThrow('No project')
  expect(calls).toEqual([])
})

it('quits every part a stage at a time, reporting what failed', async () => {
  let finishSessions!: () => void
  const sessions: Part = {
    close: () => new Promise<void>((resolve) => { finishSessions = () => { calls.push('sessions closed'); resolve() } }),
  }
  const failing: Part = { close: async () => { throw new Error('Watcher failed') } }
  const lifecycle = new Lifecycle(projects, [[sessions], [failing, { close: () => void calls.push('processes closed') }]])

  const quitting = lifecycle.quit()
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(calls).toEqual([])
  finishSessions()

  expect(await quitting).toEqual([{ part: failing, reason: new Error('Watcher failed') }])
  expect(calls).toEqual(['sessions closed', 'processes closed'])
})

describe('the order', () => {
  function part(name: string): Part {
    return {
      closeProject: async () => void calls.push(`${name} close`),
      close: async () => void calls.push(`${name} quit`),
    }
  }
  const parts = (): Parts => ({
    databases: part('databases'),
    apiWork: { close: async () => void calls.push('api work quit') },
    sessions: part('sessions'),
    ideServer: { close: async () => void calls.push('ide server quit') },
    servers: [{ close: async () => void calls.push('server quit') }],
    watchers: [{ close: async () => void calls.push('watcher quit') }],
    terminals: part('terminals'),
    supervisor: part('supervisor'),
    connections: { closeProject: async () => void calls.push('connections close') },
    projectSearch: { close: () => void calls.push('search quit') },
  })

  it('stops agents before the processes they start, when a project closes', async () => {
    await new Lifecycle(projects, stages(parts())).close('p1')

    expect(calls).toEqual(['databases close', 'sessions close', 'terminals close', 'supervisor close', 'connections close', 'project close p1'])
  })

  it('stops queries, then API calls, then agents, the IDE server and clients before the rest, when quitting', async () => {
    await new Lifecycle(projects, stages(parts())).quit()

    expect(calls).toEqual([
      'databases quit',
      'api work quit',
      'sessions quit',
      'ide server quit',
      'server quit',
      'watcher quit',
      'terminals quit',
      'supervisor quit',
      'search quit',
    ])
  })
})
