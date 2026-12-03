import type { TabNode } from 'react-resizable-panels'
import type { SessionPointer } from '../../shared/agent'
import { baseName } from '../../shared/files'
import type { GitDiffRequest } from '../../shared/git'
import type { ProcessInfo, TaskRef } from '../../shared/process'
import type { EditorPosition } from './file/FileEditor'

/**
 * What a tab shows. Saved in the project's layout, so must stay JSON-serialisable
 * and tolerate kinds written by newer versions.
 */
export type TabData =
  | { kind: 'empty' }
  | ({ kind: 'session' } & SessionPointer)
  | ({ kind: 'file'; path: string; blame?: boolean } & Partial<EditorPosition>)
  /** The tab's id identifies its shell in main. */
  | { kind: 'terminal' }
  /** Enough to start the process again after a restart. */
  | { kind: 'process'; processId: string; command: string; cwd: string; task?: TaskRef }
  | { kind: 'git' }
  | ({ kind: 'diff' } & GitDiffRequest)
  | { kind: 'commit'; hash: string }

export type Tab = TabNode<TabData>

export function createEmptyTab(): Tab {
  return { id: crypto.randomUUID(), title: 'New tab', data: { kind: 'empty' } }
}

/** One tab per session: adding a session tab that is already open selects it instead. */
export function createSessionTab(pointer: SessionPointer, title: string): Tab {
  return {
    id: `session:${pointer.agentSessionId}`,
    title: title || 'New session',
    data: { kind: 'session', ...pointer },
  }
}

/** One tab per file, like sessions. */
export function createFileTab(path: string): Tab {
  return { id: `file:${path}`, title: baseName(path), data: { kind: 'file', path } }
}

export function createTerminalTab(): Tab {
  return { id: `terminal:${crypto.randomUUID()}`, title: 'Terminal', data: { kind: 'terminal' } }
}

/** One tab per process. */
export function createProcessTab(process: ProcessInfo): Tab {
  return {
    id: `process:${process.id}`,
    title: process.command,
    data: {
      kind: 'process',
      processId: process.id,
      command: process.command,
      cwd: process.cwd,
      ...(process.task ? { task: process.task } : {}),
    },
  }
}

/** One per project. */
export function createGitTab(): Tab {
  return { id: 'git', title: 'Git', data: { kind: 'git' } }
}

/** One per file and side, so a file's staged and unstaged changes, or its change in several commits, can be open together. */
export function createDiffTab({ path, staged, from, commit }: GitDiffRequest): Tab {
  return {
    id: `diff:${commit ?? (staged ? 'staged' : 'unstaged')}:${path}`,
    title: baseName(path),
    data: { kind: 'diff', path, staged, ...(from ? { from } : {}), ...(commit ? { commit } : {}) },
  }
}

/** One per commit. */
export function createCommitTab({ hash, shortHash }: { hash: string; shortHash: string }): Tab {
  return { id: `commit:${hash}`, title: shortHash, data: { kind: 'commit', hash } }
}
