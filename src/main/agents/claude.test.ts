import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createClaudeAdapter, probe } from './claude'

describe('probe', () => {
  afterEach(() => { delete process.env.ESCRITOIRE_CLAUDE_CODE_PATH })

  it('gives up on a Claude Code that never answers, and stops it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'escritoire-claude-'))
    const pidFile = join(dir, 'pid')
    const path = join(dir, 'claude.mjs')
    await writeFile(path, `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
process.stdin.resume()
`)
    process.env.ESCRITOIRE_CLAUDE_CODE_PATH = path

    // Long enough for the fake to start and write its pid while the whole suite is loading the machine.
    await expect(probe(dir, (query) => query.supportedModels(), 2000)).rejects.toThrow("Claude Code didn't answer")
    const pid = Number(await readFile(pidFile, 'utf8'))
    await expect.poll(() => isRunning(pid)).toBe(false)
  })
})

describe('forkSession', () => {
  afterEach(() => { delete process.env.CLAUDE_CONFIG_DIR })

  async function transcript(lines: object[]) {
    const configDir = await mkdtemp(join(tmpdir(), 'escritoire-claude-config-'))
    const project = await realpath(await mkdtemp(join(tmpdir(), 'escritoire-project-')))
    const projectDir = join(configDir, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'))
    await mkdir(projectDir, { recursive: true })
    const sessionId = randomUUID()
    const common = { sessionId, cwd: project, timestamp: new Date().toISOString(), isSidechain: false, userType: 'external' }
    await writeFile(join(projectDir, `${sessionId}.jsonl`), lines.map((line) => JSON.stringify({ ...common, ...line })).join('\n') + '\n')
    process.env.CLAUDE_CONFIG_DIR = configDir
    return { project, sessionId }
  }
  const interruption = (uuid: string, parentUuid: string | null) => ({
    type: 'user',
    uuid,
    parentUuid,
    message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] },
  })

  it('starts afresh when the first message was interrupted before Claude Code recorded it', async () => {
    const { project, sessionId } = await transcript([interruption(randomUUID(), null)])
    const fork = await createClaudeAdapter().forkSession(project, sessionId, randomUUID())
    expect(fork).not.toBe(sessionId)
  })

  it("refuses a message that isn't in the transcript otherwise", async () => {
    const { project, sessionId } = await transcript([
      { type: 'user', uuid: randomUUID(), parentUuid: null, message: { role: 'user', content: 'Hello' } },
    ])
    await expect(createClaudeAdapter().forkSession(project, sessionId, randomUUID())).rejects.toThrow("Couldn't find that message")
  })
})

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
