import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ScreenOutput } from '../shared/screen'
import { installCli } from './cli/install'
import { Screens, type Viewer } from './screens'
import { Terminals } from './terminals'

let root: string
let output: ScreenOutput[]
let terminals: Terminals
let screens: Screens
let opened: { projectId: string; terminalId: string; path: string }[]
let run: { projectId: string; terminalId: string; cwd: string; command: string }[]
const size = { cols: 80, rows: 24 }

beforeEach(async () => {
  vi.stubEnv('SHELL', '/bin/sh')
  vi.stubEnv('PS1', '$ ')
  root = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-terminals-')))
  output = []
  opened = []
  run = []
  screens = new Screens()
  terminals = await newTerminals()
})

afterEach(async () => {
  await terminals.close()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

async function newTerminals() {
  const dataDir = join(root, 'data')
  return new Terminals({
    dataDir,
    projectPath: () => root,
    screens,
    binDir: await installCli(dataDir),
    onOpenFile: (projectId, terminalId, path) => opened.push({ projectId, terminalId, path }),
    onRunCommand: (projectId, terminalId, cwd, command) => run.push({ projectId, terminalId, cwd, command }),
  })
}

const received = () => output.map((o) => o.data).join('')

const viewer: Viewer = { send: (name, payload) => { if (name === 'screenOutput') output.push(payload as ScreenOutput) } }
const attach = () => screens.attach(viewer, 't', size, (given) => terminals.open('p', 't', given))
const write = (data: string) => screens.write(viewer, 't', data)

test('runs a shell in the project and keeps its screen for reattaching', async () => {
  await attach()
  write('echo "dir: $(pwd)"\r')
  await vi.waitFor(() => expect(received()).toContain(`dir: ${root}`))

  write('sleep 0.2 && echo hidden\r')
  screens.detach(viewer, 't')
  const sent = output.length
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(output.length).toBe(sent)
  const snapshot = await attach()
  expect(snapshot.data).toContain('hidden')
  expect(snapshot.data).toContain(`dir: ${root}`)
})

test('saves scrollback and directory when the project closes, and restores them once', async () => {
  await attach()
  write('mkdir sub && cd sub && echo before-close\r')
  // The output line, not the echo of the command, so the shell has changed directory.
  await vi.waitFor(() => expect(received()).toMatch(/\r\nbefore-close/))
  await terminals.closeProject('p')

  terminals = await newTerminals()
  const restored = await attach()
  expect(restored.data).toContain('before-close')
  expect(restored.data).toContain('Restored')
  write('pwd\r')
  await vi.waitFor(() => expect(received()).toContain(join(root, 'sub')))

  await terminals.closeTerminal('p', 't')
  const fresh = await attach()
  expect(fresh.data).not.toContain('before-close')
})

test('attaching twice at once restores a saved terminal to both', async () => {
  await attach()
  write('echo before-close\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\nbefore-close/))
  await terminals.closeProject('p')

  terminals = await newTerminals()
  const snapshots = await Promise.all([attach(), attach()])
  for (const snapshot of snapshots) expect(snapshot.data).toContain('before-close')
})

test('a key press after the shell exits starts a new one', async () => {
  await attach()
  write('exit\r')
  await vi.waitFor(() => expect(received()).toContain('Shell exited'))
  write('x')
  write('echo again\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\nagain/))
})

test('an unreadable saved state costs only the scrollback', async () => {
  await mkdir(join(root, 'data', 'terminals'), { recursive: true })
  await writeFile(join(root, 'data', 'terminals', 'p.json'), '{ not json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await attach()
  write('echo works\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\nworks/))
  await terminals.closeProject('p')
})

test('closing a project while a shell starts stops that shell', async () => {
  const attaching = attach()
  const closing = terminals.closeProject('p')
  await attaching
  await closing

  write('echo after-close\r')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(received()).not.toContain('after-close')
})

test('closing a tab while its shell starts stops that shell', async () => {
  const attaching = attach()
  const closing = terminals.closeTerminal('p', 't')
  await attaching
  await closing

  write('echo after-close\r')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(received()).not.toContain('after-close')
})

test('the escritoire command asks for a file to be opened, resolved from the shell\'s directory', async () => {
  await attach()
  write('mkdir "sub dir" && cd "sub dir" && escritoire "a file.txt" && escritoire /abs/b.txt && escritoire; echo "status $?"\r')
  await vi.waitFor(() => expect(received()).toContain('status 1'))
  expect(received()).toContain('Usage: escritoire <file or folder>')
  expect(received()).toContain('escritoire run <command>')
  expect(opened).toEqual([
    { projectId: 'p', terminalId: 't', path: join(root, 'sub dir', 'a file.txt') },
    { projectId: 'p', terminalId: 't', path: '/abs/b.txt' },
  ])
})

test('esc is the escritoire command under a shorter name', async () => {
  await attach()
  write('esc a.txt && esc; echo "status $?"\r')
  await vi.waitFor(() => expect(received()).toContain('status 1'))
  expect(received()).toContain('Usage: esc <file or folder>')
  expect(opened).toEqual([{ projectId: 'p', terminalId: 't', path: join(root, 'a.txt') }])
})

test('escritoire run sends the command as typed, quoted, from the shell\'s directory', async () => {
  await attach()
  write(`mkdir "a;b %c" && cd "a;b %c" && escritoire run node -e 'console.log("hi there", it'"'"'s)' "" plain; escritoire run; echo "status $?"\r`,
  )
  await vi.waitFor(() => expect(received()).toContain('status 1'))
  expect(run).toEqual([
    {
      projectId: 'p',
      terminalId: 't',
      cwd: join(root, 'a;b %c'),
      command: `node -e 'console.log("hi there", it'\\''s)' '' plain`,
    },
  ])
})

test('escritoire run refuses a command with a newline', async () => {
  await attach()
  write(`escritoire run echo 'a\nb'; echo "status $?"\r`)
  await vi.waitFor(() => expect(received()).toContain('status 1'))
  expect(run).toEqual([])
})

test('a request printed rather than sent by the shell\'s own program is ignored', async () => {
  await attach()
  write(`printf '\\033]5379;wrong;open;/etc/passwd\\033\\\\\\033]5379;;run;/;rm -rf x\\033\\\\'; echo "status $?"\r`)
  await vi.waitFor(() => expect(received()).toContain('status 0'))
  expect(opened).toEqual([])
  expect(run).toEqual([])
})

test('a new shell has a new token, so the old one is ignored', async () => {
  await attach()
  write('echo "token=$ESCRITOIRE_TERMINAL_TOKEN"\r')
  await vi.waitFor(() => expect(received()).toMatch(/\r\ntoken=[0-9a-f]{32}/))
  const first = received().match(/\r\ntoken=([0-9a-f]{32})/)![1]!
  write('exit\r')
  await vi.waitFor(() => expect(received()).toContain('Shell exited'))
  write('x')
  write(`\recho "second=$ESCRITOIRE_TERMINAL_TOKEN"\r`)
  await vi.waitFor(() => expect(received()).toMatch(/\r\nsecond=[0-9a-f]{32}/))
  expect(received()).not.toContain(`second=${first}`)
  write(`printf '\\033]5379;${first};open;/old\\033\\\\'; echo "status $?"\r`)
  await vi.waitFor(() => expect(received()).toContain('status 0'))
  expect(opened).toEqual([])
})
