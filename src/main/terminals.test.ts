import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ScreenOutput } from '../shared/screen'
import { installCli } from './cli/install'
import { Terminals } from './terminals'

let root: string
let output: ScreenOutput[]
let terminals: Terminals
let opened: { projectId: string; terminalId: string; path: string }[]
const size = { cols: 80, rows: 24 }

beforeEach(async () => {
  vi.stubEnv('SHELL', '/bin/sh')
  vi.stubEnv('PS1', '$ ')
  root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-terminals-')))
  output = []
  opened = []
  terminals = await newTerminals()
})

afterEach(async () => {
  await terminals.closeAll()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

async function newTerminals() {
  const dataDir = join(root, 'data')
  return new Terminals({
    dataDir,
    projectPath: () => root,
    send: (o) => output.push(o),
    binDir: await installCli(dataDir),
    onOpenFile: (projectId, terminalId, path) => opened.push({ projectId, terminalId, path }),
  })
}

const received = () => output.map((o) => o.data).join('')

test('runs a shell in the project and keeps its screen for reattaching', async () => {
  await terminals.attach('p', 't', size)
  terminals.write('t', 'echo "dir: $(pwd)"\r')
  await vi.waitFor(() => expect(received()).toContain(`dir: ${root}`))

  terminals.detach('t')
  const sent = output.length
  terminals.write('t', 'echo hidden\r')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(output.length).toBe(sent)
  const snapshot = await terminals.attach('p', 't', size)
  expect(snapshot.data).toContain('hidden')
  expect(snapshot.data).toContain(`dir: ${root}`)
})

test('saves scrollback and directory when the project closes, and restores them once', async () => {
  await terminals.attach('p', 't', size)
  terminals.write('t', 'mkdir sub && cd sub && echo before-close\r')
  // The output line, not the echo of the command, so the shell has changed directory.
  await vi.waitFor(() => expect(received()).toMatch(/\r\nbefore-close/))
  await terminals.closeProject('p')

  terminals = await newTerminals()
  const restored = await terminals.attach('p', 't', size)
  expect(restored.data).toContain('before-close')
  expect(restored.data).toContain('Restored')
  terminals.write('t', 'pwd\r')
  await vi.waitFor(() => expect(received()).toContain(join(root, 'sub')))

  await terminals.close('p', 't')
  const fresh = await terminals.attach('p', 't', size)
  expect(fresh.data).not.toContain('before-close')
})

test('attaching twice at once restores a saved terminal to both', async () => {
  await terminals.attach('p', 't', size)
  terminals.write('t', 'echo before-close\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\nbefore-close/))
  await terminals.closeProject('p')

  terminals = await newTerminals()
  const snapshots = await Promise.all([terminals.attach('p', 't', size), terminals.attach('p', 't', size)])
  for (const snapshot of snapshots) expect(snapshot.data).toContain('before-close')
})

test('a key press after the shell exits starts a new one', async () => {
  await terminals.attach('p', 't', size)
  terminals.write('t', 'exit\r')
  await vi.waitFor(() => expect(received()).toContain('Shell exited'))
  terminals.write('t', 'x')
  terminals.write('t', 'echo again\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\nagain/))
})

test('an unreadable saved state costs only the scrollback', async () => {
  await mkdir(join(root, 'data', 'terminals'), { recursive: true })
  await writeFile(join(root, 'data', 'terminals', 'p.json'), '{ not json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await terminals.attach('p', 't', size)
  terminals.write('t', 'echo works\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\nworks/))
  await terminals.closeProject('p')
})

test('closing a project while a shell starts stops that shell', async () => {
  const attaching = terminals.attach('p', 't', size)
  const closing = terminals.closeProject('p')
  await attaching
  await closing

  terminals.write('t', 'echo after-close\r')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(received()).not.toContain('after-close')
})

test('closing a tab while its shell starts stops that shell', async () => {
  const attaching = terminals.attach('p', 't', size)
  const closing = terminals.close('p', 't')
  await attaching
  await closing

  terminals.write('t', 'echo after-close\r')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(received()).not.toContain('after-close')
})

test('the escritoire command asks for a file to be opened, resolved from the shell\'s directory', async () => {
  await terminals.attach('p', 't', size)
  terminals.write('t', 'mkdir "sub dir" && cd "sub dir" && escritoire "a file.txt" && escritoire /abs/b.txt && escritoire; echo "status $?"\r')
  await vi.waitFor(() => expect(received()).toContain('status 1'))
  expect(received()).toContain('Usage: escritoire <file>')
  expect(opened).toEqual([
    { projectId: 'p', terminalId: 't', path: join(root, 'sub dir', 'a file.txt') },
    { projectId: 'p', terminalId: 't', path: '/abs/b.txt' },
  ])
})
