import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { Connection } from '../../shared/sql'
import { ConnectionStore } from './connection-store'

let dataDir: string

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'escritoire-connections-'))
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

const lite: Connection = { id: 'a', name: 'Lite', type: 'sqlite', path: 'app.db' }
const pg: Connection = { id: 'b', name: 'PG', type: 'postgres', url: 'postgres://me@localhost/app' }

test('saves connections and file choices across restarts', async () => {
  const store = new ConnectionStore(dataDir)
  await store.save('p', lite)
  await store.save('p', pg)
  await store.save('p', { ...lite, name: 'Renamed' })
  await store.setFileConnection('p', 'q.sql', 'b')

  expect(await new ConnectionStore(dataDir).get('p')).toEqual({
    connections: [{ ...lite, name: 'Renamed' }, pg],
    files: { 'q.sql': 'b' },
  })
  expect(await store.get('other')).toEqual({ connections: [], files: {} })
})

test("forgets a change it couldn't write", async () => {
  const store = new ConnectionStore(dataDir)
  await store.save('p', lite)
  const directory = join(dataDir, 'connections')
  const backup = join(dataDir, 'connections-backup')
  // A file blocks directory creation even when the tests run as root in CI.
  await rename(directory, backup)
  await writeFile(directory, '')
  try {
    await expect(store.save('p', pg)).rejects.toThrow()
  } finally {
    await rm(directory)
    await rename(backup, directory)
  }
  expect(await store.get('p')).toEqual({ connections: [lite], files: {} })
  expect(await new ConnectionStore(dataDir).get('p')).toEqual({ connections: [lite], files: {} })
  expect(await store.save('p', pg)).toEqual({ connections: [lite, pg], files: {} })
})

test('deleting a connection forgets the files that used it', async () => {
  const store = new ConnectionStore(dataDir)
  await store.save('p', lite)
  await store.setFileConnection('p', 'q.sql', 'a')
  expect(await store.delete('p', 'a')).toEqual({ connections: [], files: {} })
})

test('moves a password to ~/.pgpass and stores the URL without it', async () => {
  const pgpass = join(dataDir, 'pgpass')
  const store = new ConnectionStore(dataDir, pgpass)

  expect((await store.save('p', { ...pg, url: 'postgres://me:secret@localhost/app' })).connections).toEqual([pg])
  expect(await readFile(pgpass, 'utf8')).toBe('localhost:5432:app:me:secret\n')

  await store.save('p', { ...pg, url: 'postgres://me@localhost/app?password=changed' })
  expect(await readFile(pgpass, 'utf8')).toBe('localhost:5432:app:me:changed\n')
  expect(await new ConnectionStore(dataDir, pgpass).get('p')).toEqual({ connections: [pg], files: {} })
})

test('writes no password for a connection it refuses', async () => {
  const pgpass = join(dataDir, 'pgpass')
  const store = new ConnectionStore(dataDir, pgpass)
  await expect(store.save('p', { ...pg, name: ' ', url: 'postgres://me:secret@localhost/app' })).rejects.toThrow('needs a name')
  await expect(store.save('p', { ...pg, url: 'mysql://me@localhost/app' })).rejects.toThrow('postgres://')
  await expect(readFile(pgpass, 'utf8')).rejects.toThrow()
  expect((await store.get('p')).connections).toEqual([])
})

test('removing the project removes its connections', async () => {
  const store = new ConnectionStore(dataDir)
  await store.save('p', lite)
  await store.removeProject('p')
  expect(await new ConnectionStore(dataDir).get('p')).toEqual({ connections: [], files: {} })
})
