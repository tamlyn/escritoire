import { FileIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Project } from '../../shared/api'
import { api } from './api'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog'
import { openablePath } from './files'
import { fuzzyFinder } from './fuzzy'
import { Highlighted, Hint } from './palette'

const fileLimit = 50

type Props = {
  project: Project | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenFile: (path: string) => void
}

/** The active project's files by fuzzy name, or any file by its full path (starting with / or ~). */
export function FilePalette({ project, open, onOpenChange, onOpenFile }: Props) {
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState('')
  const isPath = query.startsWith('/') || query.startsWith('~')
  const files = useProjectFiles(open ? (project?.id ?? null) : null)
  const findFiles = useMemo(() => fuzzyFinder(files, { path: (path) => path, limit: fileLimit }), [files])
  const matches = isPath ? [] : findFiles(query)

  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  async function openFile(path: string) {
    onOpenFile(project ? await openablePath(project.id, project.path, path) : path)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[15%] translate-y-0 overflow-hidden p-0 sm:max-w-[620px]" showCloseButton={false}>
        <DialogTitle className="sr-only">Open a file</DialogTitle>
        <DialogDescription className="sr-only">Choose a file in this project, or type the full path of any file</DialogDescription>
        <Command shouldFilter={false} value={isPath ? query : highlighted} onValueChange={setHighlighted}>
          <CommandInput value={query} onValueChange={setQuery} placeholder="Open a file, or type a full path…" />
          <CommandList className="max-h-[400px]">
            {isPath ? (
              <CommandGroup>
                <CommandItem value={query} onSelect={() => openFile(query)}>
                  <FileIcon />
                  <span className="truncate">Open {query}</span>
                </CommandItem>
              </CommandGroup>
            ) : (
              <>
                <CommandEmpty>No matching files.</CommandEmpty>
                {matches.length > 0 && (
                  <CommandGroup>
                    {matches.map(({ item: path, positions }) => (
                      <CommandItem key={path} value={path} onSelect={() => openFile(path)}>
                        <FileIcon />
                        <span className="truncate">
                          <Highlighted text={path} positions={positions} />
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </>
            )}
          </CommandList>
          <div className="bg-chrome text-muted-foreground compact:hidden flex gap-x-5 border-t px-4 py-2.5 text-xs">
            <Hint keys={['↵']}>Open</Hint>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

/** Listed afresh each time the palette opens, so files an agent has just created appear. */
function useProjectFiles(projectId: string | null): string[] {
  const [files, setFiles] = useState<string[]>([])
  useEffect(() => {
    if (projectId === null) return setFiles([])
    let cancelled = false
    api.listProjectFiles(projectId).then(
      (result) => !cancelled && setFiles(result),
      (error) => console.error('Could not list the project files:', error),
    )
    return () => {
      cancelled = true
    }
  }, [projectId])
  return files
}
