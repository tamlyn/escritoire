import { type ComponentProps, createContext, useContext, useEffect, useMemo, useState } from 'react'
import { defaultComponents, defaultRemarkPlugins, type ExtraProps } from 'streamdown'
import { resolvePath } from '../../../shared/files'
import { api } from '../api'
import { base64Blob } from '../file/MediaView'
import { revealLine } from '../file/reveal'
import { openablePath, projectRelativePath, useProjectFileList } from '../files'
import { useProject } from '../project-context'
import { type FileRef, parseFileHref, remarkFileLinks } from './file-refs'

type FileLinks = {
  projectId: string
  /** The path to open, or `null` if a path found in text isn't one of the project's files. */
  resolve: (ref: FileRef, detected: boolean) => string | null
  open: (path: string, line: number | undefined) => void
}

const FileLinksContext = createContext<FileLinks | null>(null)

/**
 * Lets links in agent messages, or a Markdown file, open files and show images.
 * Links written in a file are relative to its `directory`.
 */
export function FileLinksProvider({ directory = '', onOpenFile, children }: {
  directory?: string
  onOpenFile: (path: string) => void
  children: React.ReactNode
}) {
  const project = useProject()
  const files = useProjectFileList(project.id)

  const links = useMemo((): FileLinks => {
    return {
      projectId: project.id,
      resolve(ref, detected) {
        // Paths found in prose are usually the project's, wherever they're written.
        const path = projectRelativePath(project.path, detected ? ref.path.replace(/^\.\//, '') : resolvePath(directory, ref.path))
        // Absolute paths are unambiguous; relative ones in prose often aren't paths at all.
        if (detected && !path.startsWith('/') && !files?.has(path)) return null
        return path
      },
      open(path, line) {
        void openablePath(project.id, project.path, path).then((openable) => {
          onOpenFile(openable)
          // After the tab is shown, so an editor that was already open can scroll.
          if (line) requestAnimationFrame(() => revealLine(project.id, openable, line))
        })
      },
    }
  }, [project.id, project.path, directory, files, onOpenFile])

  return <FileLinksContext.Provider value={links}>{children}</FileLinksContext.Provider>
}

/** Opens a file in an editor tab, where the transcript can. */
export function useOpenFile(): ((path: string) => void) | null {
  const links = useContext(FileLinksContext)
  return links && ((path) => links.open(path, undefined))
}

const DefaultLink = defaultComponents.a!

function MessageLink(props: ComponentProps<'a'> & ExtraProps) {
  const links = useContext(FileLinksContext)
  const ref = props.href ? parseFileHref(props.href) : null
  if (!ref) return <DefaultLink {...props} />
  const path = links?.resolve(ref, ref.detected)
  if (!links || !path) return <>{props.children}</>
  return (
    <a
      href="#"
      title={ref.line ? `${path}:${ref.line}` : path}
      onClick={(event) => {
        event.preventDefault()
        links.open(path, ref.line)
      }}
      className="text-link wrap-anywhere hover:underline"
    >
      {props.children}
    </a>
  )
}

const DefaultImage = defaultComponents.img!

function MessageImage(props: ComponentProps<'img'> & ExtraProps) {
  const links = useContext(FileLinksContext)
  const ref = typeof props.src === 'string' ? parseFileHref(props.src) : null
  const path = ref && links?.resolve(ref, false)
  const url = useImageUrl(links?.projectId, path)
  if (!ref) return <DefaultImage {...props} />
  return url ? <DefaultImage {...props} src={url} /> : <>{props.alt}</>
}

function useImageUrl(projectId: string | undefined, path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!projectId || !path) return
    let created: string | undefined
    let cancelled = false
    void api.readFile(projectId, path).then((content) => {
      const blob = content.kind === 'media'
        ? base64Blob(content.mimeType, content.base64)
        : content.kind === 'text' && /\.svg$/i.test(path)
          ? new Blob([content.text], { type: 'image/svg+xml' })
          : null
      if (cancelled || !blob) return
      created = URL.createObjectURL(blob)
      setUrl(created)
    }, console.error)
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
      setUrl(null)
    }
  }, [projectId, path])
  return url
}

/** Streamdown props for Markdown whose file paths open the editor and whose images are the project's files. */
export const fileLinkProps = {
  remarkPlugins: [...Object.values(defaultRemarkPlugins), remarkFileLinks],
  components: { a: MessageLink, img: MessageImage },
}
