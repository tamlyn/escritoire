import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readlink } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { delimiter } from 'node:path'
import { promisify } from 'node:util'
import type { ScreenSize } from '../shared/screen'
import { deleteJson, projectJsonPath, readJson, writeJson } from './json-file'
import { notice, type PtyScreen } from './screen'
import type { Screens } from './screens'

/** What's kept of a terminal between a project closing and reopening. */
type SavedTerminal = { cwd: string; scrollback: string }
type ProjectTerminals = Record<string, SavedTerminal>

type TerminalsOptions = {
  dataDir: string
  projectPath: (projectId: string) => string
  screens: Screens
  /** Holds the `escritoire` command, which terminals (not processes or agents) get on their PATH. */
  binDir: string
  /** A program in the terminal asked for the file to be opened. */
  onOpenFile: (projectId: string, terminalId: string, path: string) => void
  /** A program in the terminal asked for a command to be run under the IDE, in an absolute directory. */
  onRunCommand: (projectId: string, terminalId: string, cwd: string, command: string) => void
}

/**
 * Interactive shells, one per terminal tab, keyed by tab id. Scrollback and
 * working directory are saved when the project closes, for the tab to restore.
 */
export class Terminals {
  private readonly terminals = new Map<string, ShellTerminal>()
  private readonly saved = new Map<string, Promise<ProjectTerminals>>()
  private readonly starting = new Map<string, { projectId: string; terminal: Promise<ShellTerminal> }>()

  constructor(private readonly options: TerminalsOptions) {}

  /** The terminal's screen, starting its shell if it isn't running and restoring saved scrollback and directory. */
  async open(projectId: string, terminalId: string, size: ScreenSize): Promise<PtyScreen> {
    const terminal = this.terminals.get(terminalId) ?? (await this.start(projectId, terminalId, size))
    return terminal.screen
  }

  /** Shared by attaches at once, since only the first can take the saved state. */
  private start(projectId: string, terminalId: string, size: ScreenSize): Promise<ShellTerminal> {
    let starting = this.starting.get(terminalId)?.terminal
    if (!starting) {
      starting = (async () => {
        const saved = await this.takeSaved(projectId, terminalId)
        const terminal = new ShellTerminal(projectId, this.options.screens.create(terminalId, size), saved?.scrollback, this.options.binDir)
        terminal.screen.onRequest = (request) => {
          if (request.type === 'open') this.options.onOpenFile(projectId, terminalId, request.path)
          else this.options.onRunCommand(projectId, terminalId, request.cwd, request.command)
        }
        // Typing into a terminal whose shell has exited starts a new one.
        terminal.screen.onStoppedInput = () => terminal.start(this.options.projectPath(projectId))
        terminal.start(saved?.cwd ?? this.options.projectPath(projectId))
        this.terminals.set(terminalId, terminal)
        return terminal
      })().finally(() => this.starting.delete(terminalId))
      this.starting.set(terminalId, { projectId, terminal: starting })
    }
    return starting
  }

  /** Stops the shell and forgets the terminal, as when its tab is closed. */
  async closeTerminal(projectId: string, terminalId: string): Promise<void> {
    await this.finishStarting((starting) => starting === terminalId)
    this.options.screens.dispose(terminalId)
    this.terminals.delete(terminalId)
    await this.takeSaved(projectId, terminalId)
  }

  /** Stops the project's shells, saving each one's scrollback and directory for its tab to restore. */
  async closeProject(projectId: string): Promise<void> {
    await this.finishStarting((_, starting) => starting === projectId)
    const closing = [...this.terminals].filter(([, terminal]) => terminal.projectId === projectId)
    if (closing.length === 0) return
    for (const [terminalId] of closing) this.terminals.delete(terminalId)
    const saved = await this.loadSaved(projectId)
    // Together, since finding a shell's directory runs `lsof` on macOS.
    await Promise.all(closing.map(async ([terminalId, terminal]) => {
      saved[terminalId] = await terminal.save(this.options.projectPath(projectId))
      // A tab attaching while this saved has started a new shell under the same id.
      this.options.screens.dispose(terminalId, terminal.screen)
    }))
    await writeJson(this.path(projectId), saved)
  }

  /** Stops the project's shells without saving them, and forgets what was saved. */
  async removeProject(projectId: string): Promise<void> {
    await this.finishStarting((_, starting) => starting === projectId)
    for (const [terminalId, terminal] of this.terminals) {
      if (terminal.projectId !== projectId) continue
      this.options.screens.dispose(terminalId)
      this.terminals.delete(terminalId)
    }
    this.saved.delete(projectId)
    await deleteJson(this.path(projectId))
  }

  async close(): Promise<void> {
    const projectIds = new Set([...this.terminals.values()].map((t) => t.projectId))
    await Promise.all([...projectIds].map((projectId) => this.closeProject(projectId)))
  }

  /**
   * A shell still starting joins the terminals once it has, and its saved state
   * is being taken, so stopping or saving waits for it rather than miss it.
   */
  private async finishStarting(matches: (terminalId: string, projectId: string) => boolean): Promise<void> {
    const starting = [...this.starting].filter(([terminalId, { projectId }]) => matches(terminalId, projectId))
    await Promise.allSettled(starting.map(([, { terminal }]) => terminal))
  }

  /** Saved state is used once: a running terminal is saved again when it closes. */
  private async takeSaved(projectId: string, terminalId: string): Promise<SavedTerminal | undefined> {
    const saved = await this.loadSaved(projectId)
    const terminal = saved[terminalId]
    if (!terminal) return undefined
    delete saved[terminalId]
    await writeJson(this.path(projectId), saved)
    return terminal
  }

  private loadSaved(projectId: string): Promise<ProjectTerminals> {
    let saved = this.saved.get(projectId)
    if (!saved) {
      // Unreadable saved state only costs the scrollback, so it mustn't stop terminals working.
      saved = readJson(this.path(projectId)).then(
        (value) => (value as ProjectTerminals) ?? {},
        (error: unknown) => {
          console.error(error)
          return {}
        },
      )
      this.saved.set(projectId, saved)
    }
    return saved
  }

  private path(projectId: string): string {
    return projectJsonPath(this.options.dataDir, 'terminals', projectId)
  }
}

class ShellTerminal {
  constructor(
    readonly projectId: string,
    readonly screen: PtyScreen,
    restoredScrollback: string | undefined,
    private readonly binDir: string,
  ) {
    if (restoredScrollback) {
      this.screen.write(restoredScrollback)
      this.screen.write(`${notice(`Restored ${new Date().toLocaleString()}`)}\r\n`)
    }
  }

  start(cwd: string): void {
    const shell = process.env.SHELL || userInfo().shell || '/bin/sh'
    const path = [this.binDir, process.env.PATH].filter(Boolean).join(delimiter)
    // New for each shell, so nothing from an earlier one (or its scrollback) can ask for anything.
    const token = randomBytes(16).toString('hex')
    this.screen.requestToken = token
    this.screen.spawn(shell, [], cwd, () => {}, () => {
      this.screen.write(notice('Shell exited. Press any key to start a new one.'))
    }, { PATH: path, ESCRITOIRE_TERMINAL_TOKEN: token })
  }

  async save(fallbackCwd: string): Promise<SavedTerminal> {
    const pid = this.screen.pid
    const cwd = (pid && (await workingDirectory(pid))) || fallbackCwd
    return { cwd, scrollback: (await this.screen.snapshot()).data }
  }
}

const execFileAsync = promisify(execFile)

async function workingDirectory(pid: number): Promise<string | undefined> {
  try {
    if (process.platform === 'linux') return await readlink(`/proc/${pid}/cwd`)
    const { stdout } = await execFileAsync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
    return stdout.split('\n').find((line) => line.startsWith('n'))?.slice(1)
  } catch {
    return undefined
  }
}
