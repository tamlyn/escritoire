import { flushers } from '../api'

type OpenEditor = { projectId: string; path: string; flush: () => Promise<void> }

const editors = new Set<OpenEditor>()

/** An edit that couldn't be saved, which its editor shows. */
export class UnsavedFileError extends Error {
  constructor(readonly path: string, cause: unknown) {
    super(`Couldn't save ${path}`, { cause })
  }
}

/** Registers an editor's flush, for quitting and reconnecting, and for leaving its file or project. */
export function openEditor(projectId: string, path: string, flush: () => Promise<void>): () => void {
  const editor = { projectId, path, flush }
  editors.add(editor)
  flushers.add(flush)
  return () => {
    editors.delete(editor)
    flushers.delete(flush)
  }
}

/**
 * Saves the project's editors, or only those of one file, before they close.
 * An editor's own save on closing has nowhere left to show an error, so a
 * caller that gets an `UnsavedFileError` keeps that file open instead.
 */
export async function saveEditors(projectId: string, path?: string): Promise<void> {
  const leaving = [...editors].filter((editor) => editor.projectId === projectId && (path === undefined || editor.path === path))
  await Promise.all(leaving.map((editor) => editor.flush().catch((error: unknown) => {
    throw new UnsavedFileError(editor.path, error)
  })))
}
