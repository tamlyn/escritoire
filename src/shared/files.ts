/** Paths are relative to the project root and use `/`; the root itself is `''`. */
export type DirectoryEntry = { name: string; path: string; isDirectory: boolean }

export type FileContent =
  | { kind: 'text'; text: string }
  | { kind: 'binary' }
  /** A format the browser can show by itself: an image, PDF, audio or video. */
  | { kind: 'media'; mimeType: string; base64: string }
  | { kind: 'notUtf8' }
  | { kind: 'tooLarge'; size: number }
  | { kind: 'missing' }

export type WriteResult = 'saved' | 'missing'

/** Why a save was refused: the file changed on disk since the editor last read it. */
export const changedOnDiskMessage = 'File changed on disk. Copy your edits and reopen the tab to resolve the conflict.'

/** Paths affected by tree mutations or content changes. */
export type FilesChanged = { projectId: string; paths: string[] }

export function parentPath(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** A path written relative to `directory`, such as a link in a Markdown file; absolute and `~/` paths stand alone. */
export function resolvePath(directory: string, path: string): string {
  if (path.startsWith('/') || path.startsWith('~/')) return path
  const segments = directory ? directory.split('/') : []
  for (const segment of path.split('/')) {
    if (segment === '..' && segments.length > 0 && segments.at(-1) !== '..') segments.pop()
    else if (segment !== '.' && segment !== '') segments.push(segment)
  }
  return segments.join('/')
}
