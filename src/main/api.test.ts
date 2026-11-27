import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Api, Events } from '../shared/api'
import { type ApiServices, createApi, handleApi } from './api'
import { type Client, Clients } from './clients'
import { ProjectFiles } from './project-files'
import { ConnectionStore } from './sql/connection-store'
import { Work } from './work'

/** A service the test doesn't exercise, with only the methods it does. */
const fake = <T>(partial: object = {}): T => partial as T

type Received = { name: keyof Events; payload: unknown }[]

let root: string
let dataDir: string
let services: ApiServices
let clients: Clients
let closed: string[]

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-api-')))
  dataDir = await mkdtemp(join(tmpdir(), 'escritoire-api-data-'))
  clients = new Clients({
    lastActiveProject: () => null,
    isProjectOpen: () => true,
    sessions: fake(),
    watch: () => {},
  })
  const files = new ProjectFiles({
    projectPath: () => root,
    send: () => {},
    trash: (path) => rm(path),
    onRenamed: async (projectId, from, to) => void (await connections.moveFiles(projectId, from, to)),
  })
  const connections = new ConnectionStore(dataDir, join(dataDir, 'pgpass'))
  closed = []
  services = {
    clients,
    files,
    connections,
    projects: fake({ getProject: (id: string) => ({ id, path: root, name: 'Project', isOpen: true }) as never }),
    databases: fake({
      closeConnection: async (_projectId: string, connectionId: string) => void closed.push(`close ${connectionId}`),
    }),
    remote: fake({ state: () => ({}) as never, checkTailscale: async () => {} }),
    push: fake(),
    sessions: fake(),
    lifecycle: fake(),
    fileLists: fake({ get: async () => [] }),
    projectSearch: fake({
      search: (_path: string, _files: string[], _query: unknown, signal: AbortSignal) =>
        new Promise((resolve) => {
          if (signal.aborted) resolve(null)
          signal.addEventListener('abort', () => resolve(null))
        }),
    }),
    terminals: fake(),
    screens: fake(),
    supervisor: fake(),
  }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(dataDir, { recursive: true, force: true })
})

function connect(deviceId: string | null = null): { api: Api; client: Client; received: Received } {
  const received: Received = []
  const client = clients.connect((name, payload) => received.push({ name, payload }), { deviceId })
  return { api: createApi(client, services), client, received }
}

test('tells the other clients about a saved write, and nobody about a conflict', async () => {
  await writeFile(join(root, 'notes.md'), 'one')
  const a = connect()
  const b = connect()

  expect(await a.api.writeFile('p', 'notes.md', 'two', 'one')).toBe('saved')
  await expect(a.api.writeFile('p', 'notes.md', 'three', 'one')).rejects.toThrow()

  expect(a.received).toEqual([])
  expect(b.received).toEqual([{ name: 'filesChanged', payload: { projectId: 'p', paths: ['notes.md'] } }])
})

test('moves SQL file connections with a renamed file or directory', async () => {
  const { api } = connect()
  await api.createFile('p', 'queries/q.sql')
  await api.setFileConnection('p', 'queries/q.sql', 'db')

  await api.renameFile('p', 'queries', 'sql')

  expect((await api.listConnections('p')).files).toEqual({ 'sql/q.sql': 'db' })
})

test('saves a connection without its password, then closes its open database', async () => {
  const { api } = connect()
  const saved = await api.saveConnection('p', { id: 'db', name: 'DB', type: 'postgres', url: 'postgres://me:secret@localhost/app' })

  expect(saved.connections).toEqual([{ id: 'db', name: 'DB', type: 'postgres', url: 'postgres://me@localhost/app' }])
  expect(await api.listConnections('p')).toEqual(saved)
  expect(closed).toEqual(['close db'])
})

test('closes a connection before deleting it, so no run outlives it', async () => {
  const { api } = connect()
  await api.saveConnection('p', { id: 'db', name: 'DB', type: 'sqlite', path: 'app.db' })
  closed.length = 0
  const remaining = vi.fn()
  services.connections.delete = async (...args) => {
    remaining(closed.slice())
    return ConnectionStore.prototype.delete.apply(services.connections, args)
  }

  expect((await api.deleteConnection('p', 'db')).connections).toEqual([])
  expect(remaining).toHaveBeenCalledWith(['close db'])
})

test("abandons a client's earlier search, but not another client's", async () => {
  const a = connect()
  const b = connect()
  const first = a.api.searchProject('p', { text: 'one' } as never)
  const other = b.api.searchProject('p', { text: 'other' } as never)
  let otherSettled = false
  void other.then(() => { otherSettled = true })

  void a.api.searchProject('p', { text: 'two' } as never)

  expect(await first).toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(otherSettled).toBe(false)
})

test('keeps remote access management to the desktop', async () => {
  await expect(connect('phone').api.getRemoteAccess()).rejects.toThrow('Only the desktop')
  await expect(connect().api.getRemoteAccess()).resolves.toEqual({})
})

test('refuses an unknown method', async () => {
  const handle = handleApi(connect().api, new Work())
  await expect(handle('dropDatabase', [])).rejects.toThrow('Unknown method: dropDatabase')
})
