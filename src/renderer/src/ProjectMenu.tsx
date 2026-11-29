import { ArrowUpLeftIcon, ChevronsUpDownIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon, FoldersIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { SessionSummary } from '../../shared/agent'
import type { AppState, Project } from '../../shared/api'
import { needingAttention } from '../../shared/attention'
import { api, errorMessage } from './api'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from './components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover'
import { fuzzyFinder } from './fuzzy'
import { Highlighted, Hint } from './palette'
import { type ProjectActivity, projectActivity } from './project-activity'
import { menuProjects, tildePath } from './project-menu'
import { useAllProcesses } from './processes'
import { enablePush, pushOffer } from './remote/push'
import { SessionIndicator } from './session/SessionIndicator'
import { agentNames } from './session/StartSession'
import { useSessionSummaries } from './sessions'
import { hasModifier, modifierLabel } from './shortcuts'

const matchLimit = 20

type Props = {
  state: AppState
  /** Names the current project on its trigger, as there are no tiles to. */
  compact: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  query: string
  onQueryChange: (query: string) => void
  openFolderShortcut: string
  /** Only on a desktop: a phone opens a folder by typing its path. */
  onOpenFolder: () => void
  /** Why the folder picked with `onOpenFolder` couldn't be opened, shown when the menu next opens. */
  folderError: string | null
  onOpenPath: (path: string) => Promise<void>
  /** Makes the typed folder, which doesn't exist yet, and opens it. */
  onCreatePath: (path: string) => Promise<void>
  onActivate: (projectId: string) => void
  onClose: (projectId: string) => void
  onRemove: (projectId: string) => void
  onSelectSession: (session: SessionSummary) => void
}

/**
 * Every project, and the sessions in each that need the user or still have a
 * tab, to switch to either. Typing filters the projects, or with a path
 * (starting with / or ~) completes a folder to open; on a desktop the search
 * box appears once the user starts typing. Its trigger counts the sessions
 * needing the user anywhere.
 */
export function ProjectMenu(props: Props) {
  const { state, compact, open, onOpenChange, query } = props
  const summaries = useSessionSummaries()
  const processes = useAllProcesses()
  const activity = useMemo(() => projectActivity([], processes), [processes])
  const home = useHomeDirectory()
  const displayPath = (project: Project) => (home ? tildePath(project.path, home) : project.path)
  const { open: openProjects, recent } = useMemo(() => menuProjects(state, summaries), [state, summaries])
  const needing = useMemo(() => needingAttention(summaries).length, [summaries])
  const findProjects = useMemo(
    () => fuzzyFinder(state.projects, { path: (p) => (home ? tildePath(p.path, home) : p.path), limit: matchLimit }),
    [state.projects, home],
  )
  const [highlighted, setHighlighted] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [offer, setOffer] = useState(pushOffer)
  const [pushFailed, setPushFailed] = useState(false)

  const isPath = query.startsWith('/') || query.startsWith('~')
  const { completions, completedPath } = useDirectoryCompletions(isPath ? query : null)
  const matches = query && !isPath ? findProjects(query) : null
  const openValue = query.endsWith('/') ? query.slice(0, -1) : null
  const folders = completions.filter((path) => path !== openValue)
  // Only once the completions are for what's typed, or an existing folder would be offered for creation while they load.
  const createValue = openValue === null && completedPath === query && !completions.includes(query) ? `create:${query}` : null
  const pathValues = [...(openValue === null ? [] : [openValue]), ...folders, ...(createValue === null ? [] : [createValue])]
  // cmdk keeps a removed item's value when several items disappear in one render.
  const selected = isPath && !pathValues.includes(highlighted) ? (pathValues[0] ?? '') : highlighted
  const highlightedProject = state.projects.find((p) => projectValue(p) === selected)
  const activeProject = state.projects.find((p) => p.id === state.activeProjectId)

  // Each time it opens, a fresh list from the top, even if it reopens before it finished closing.
  const [wasOpen, setWasOpen] = useState(open)
  const [opens, setOpens] = useState(0)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setOpens((count) => count + 1)
      setHighlighted('')
      setError(props.folderError)
    }
  }

  function turnOnNotifications() {
    enablePush().then(() => setOffer(pushOffer()), (error: unknown) => {
      console.error(error)
      setPushFailed(true)
    })
  }

  async function openPath(path: string, open = props.onOpenPath) {
    try {
      await open(path)
      onOpenChange(false)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  function closeThen(action: () => void) {
    onOpenChange(false)
    action()
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (isPath && event.key === 'Tab' && selected) {
      event.preventDefault()
      props.onQueryChange(`${selected}/`)
      return
    }
    if (isPath || !highlightedProject || !hasModifier(event)) return
    if (event.key === 'w') {
      event.preventDefault()
      props.onClose(highlightedProject.id)
    } else if (event.key === 'Backspace') {
      event.preventDefault()
      props.onRemove(highlightedProject.id)
    }
  }

  const projectItem = (project: Project, positions?: Set<number>) => (
    <CommandItem key={project.id} value={projectValue(project)} onSelect={() => closeThen(() => props.onActivate(project.id))}>
      <span className={`shrink-0 whitespace-nowrap ${project.isOpen ? 'font-semibold' : 'text-muted-foreground'}`}>{project.name}</span>
      <span className="text-muted-foreground compact:hidden min-w-0 truncate text-xs">
        <Highlighted text={displayPath(project)} positions={positions ?? new Set()} />
      </span>
      <span className="text-muted-foreground ml-auto flex shrink-0 items-center gap-2 pl-2 text-xs">
        <ProcessIndicators activity={activity.get(project.id)} />
        {project.id === state.activeProjectId && 'current'}
      </span>
    </CommandItem>
  )

  const needingLabel = `${needing} ${needing === 1 ? 'session needs' : 'sessions need'} you`
  const count = needing > 0 && (
    <span className="bg-selected text-foreground flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold">
      {needing}
    </span>
  )
  const buttonClass = 'hover:bg-accent data-[state=open]:bg-selected flex h-7 items-center rounded-sm [-webkit-app-region:no-drag]'

  return (
    <>
      {/* Modal, as a menu is: the rest of the window can't be clicked or read past it. */}
      <Popover open={open} onOpenChange={onOpenChange} modal>
        {compact ? (
          <PopoverTrigger className={`${buttonClass} gap-1.5 px-2 font-medium`}>
            {activeProject?.name ?? 'No project'}
            <ChevronsUpDownIcon className="text-muted-foreground size-3.5" />
          </PopoverTrigger>
        ) : (
          <PopoverTrigger
            aria-label={needing === 0 ? 'Projects' : `Projects: ${needingLabel}`}
            title="Projects and sessions"
            className={`${buttonClass} text-muted-foreground hover:text-foreground data-[state=open]:text-foreground min-w-7 justify-center gap-1.5 px-1.5`}
          >
            <FoldersIcon className="size-4" />
            {count}
          </PopoverTrigger>
        )}
        <PopoverContent
          align="start"
          className="w-[30rem] max-w-[calc(100vw-1rem)] overflow-hidden p-0"
          // A phone's keyboard would cover the list; filtering is a tap away.
          onOpenAutoFocus={(event) => compact && event.preventDefault()}
        >
          <Command key={opens} shouldFilter={false} value={selected} onValueChange={setHighlighted} onKeyDown={onKeyDown} loop>
            {/* Hidden rather than removed, so it has the focus to catch the first key. */}
            <div className={compact || query ? undefined : 'sr-only'}>
              <CommandInput
                value={query}
                onValueChange={(value) => {
                  props.onQueryChange(value)
                  setError(null)
                }}
                placeholder="Filter projects, or type a path…"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            {error && <div className="text-destructive border-b px-3 py-2">{error}</div>}
            <CommandList className="max-h-[min(60vh,520px)] [&_[cmdk-group]+[cmdk-group]]:border-t">
              {isPath ? (
                <CommandGroup>
                  {openValue !== null && (
                    <CommandItem value={openValue} onSelect={() => void openPath(query)}>
                      <FolderOpenIcon />
                      Open {query}
                    </CommandItem>
                  )}
                  {folders.map((path) => (
                    <CommandItem key={path} value={path} onSelect={() => void openPath(path)}>
                      <FolderIcon />
                      <span className="min-w-0 truncate">{path}</span>
                      {compact && (
                        // A phone has no Tab key: this fills in the folder to carry on typing, as a search app's suggestions do.
                        <button
                          type="button"
                          aria-label={`Complete ${path}`}
                          // Keeps focus, and so the keyboard, in the search box.
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={(event) => {
                            event.stopPropagation()
                            props.onQueryChange(`${path}/`)
                            setError(null)
                          }}
                          className="-my-1.5 -mr-2.5 ml-auto flex size-11 shrink-0 items-center justify-center"
                        >
                          <ArrowUpLeftIcon />
                        </button>
                      )}
                    </CommandItem>
                  ))}
                  {createValue !== null && (
                    <CommandItem value={createValue} onSelect={() => void openPath(query, props.onCreatePath)}>
                      <FolderPlusIcon />
                      Create folder {query}
                    </CommandItem>
                  )}
                </CommandGroup>
              ) : matches ? (
                <>
                  <CommandEmpty>No matching projects. Type a path to open a folder.</CommandEmpty>
                  {matches.length > 0 && <CommandGroup>{matches.map(({ item, positions }) => projectItem(item, positions))}</CommandGroup>}
                </>
              ) : (
                <>
                  {!compact && (
                    <CommandGroup>
                      <CommandItem value="open-folder" onSelect={() => closeThen(props.onOpenFolder)}>
                        <FolderOpenIcon />
                        Open folder…
                        <CommandShortcut>{props.openFolderShortcut}</CommandShortcut>
                      </CommandItem>
                    </CommandGroup>
                  )}
                  {openProjects.length > 0 && (
                    <CommandGroup>
                      {openProjects.map(({ project, sessions }) => (
                        <div key={project.id} role="group" aria-label={project.name}>
                          {projectItem(project)}
                          {sessions.map((session) => (
                            <CommandItem
                              key={session.agentSessionId}
                              value={`session:${session.agentSessionId}`}
                              onSelect={() => closeThen(() => props.onSelectSession(session))}
                              // The working dot is the highlight's colour.
                              className="data-[selected=true]:[&_.bg-primary]:bg-primary-foreground min-h-8 pl-6"
                            >
                              <SessionDot session={session} />
                              <span className="truncate">{session.title || 'New session'}</span>
                              <span className="text-muted-foreground ml-auto shrink-0 pl-3 text-xs">{agentNames[session.agent]}</span>
                            </CommandItem>
                          ))}
                        </div>
                      ))}
                    </CommandGroup>
                  )}
                  {recent.length > 0 && (
                    <CommandGroup heading="Recent">
                      {recent.map((project) => projectItem(project))}
                    </CommandGroup>
                  )}
                  {offer === 'enable' && (
                    <CommandGroup>
                      <CommandItem value="notify" onSelect={turnOnNotifications}>
                        {pushFailed ? "Couldn't turn on notifications. Try again" : 'Notify this phone'}
                      </CommandItem>
                    </CommandGroup>
                  )}
                  {offer === 'install' && (
                    <CommandGroup>
                      <CommandItem value="install" disabled>
                        Add to Home Screen to get notifications
                      </CommandItem>
                    </CommandGroup>
                  )}
                </>
              )}
            </CommandList>
            <div className="bg-chrome text-muted-foreground compact:hidden flex flex-wrap gap-x-5 gap-y-1.5 border-t px-4 py-2.5 text-xs">
              {isPath ? (
                <>
                  <Hint keys={['Tab']}>Complete</Hint>
                  <Hint keys={['↵']}>{selected === createValue ? 'Create' : 'Open'}</Hint>
                </>
              ) : highlightedProject ? (
                <>
                  <Hint keys={['↵']}>Switch</Hint>
                  <Hint keys={[modifierLabel, 'W']}>Close project</Hint>
                  <Hint keys={[modifierLabel, '⌫']}>Remove from list</Hint>
                </>
              ) : (
                <Hint keys={['↵']}>Open</Hint>
              )}
            </div>
          </Command>
        </PopoverContent>
      </Popover>
      {compact && count && (
        // Beside the project's name rather than in it, since the sessions may be anywhere.
        <button type="button" aria-label={needingLabel} onClick={() => onOpenChange(true)} className={`${buttonClass} px-1`}>
          {count}
        </button>
      )}
    </>
  )
}

const projectValue = (project: Project) => `project:${project.id}`

/** A read session that still has a tab gets a grey dot, so every row has one. */
function SessionDot({ session }: { session: SessionSummary }) {
  if (session.attention === null && session.status !== 'working' && session.status !== 'errored') {
    return <span role="img" aria-label="Read" className="bg-muted-foreground/50 size-1.5 shrink-0 rounded-full" />
  }
  return <SessionIndicator summary={session} />
}

/** The project's processes, since its sessions are listed under it. */
function ProcessIndicators({ activity }: { activity: ProjectActivity | undefined }) {
  const dot = (count: number, color: string, label: string) =>
    count > 0 && (
      <span role="img" aria-label={`${count} ${label}`} className="flex items-center gap-1">
        <span className={`size-2 rounded-full ${color}`} />
        {count > 1 && count}
      </span>
    )
  return (
    <>
      {dot(activity?.running ?? 0, 'bg-primary in-data-[selected=true]:bg-primary-foreground', 'running')}
      {dot(activity?.failed ?? 0, 'bg-destructive', 'crashed')}
    </>
  )
}

// It can't change while the app runs.
let homeDirectory: string | null = null

function useHomeDirectory(): string | null {
  const [home, setHome] = useState(homeDirectory)
  useEffect(() => {
    if (homeDirectory !== null) return
    api.homeDirectory().then((result) => {
      homeDirectory = result
      setHome(result)
    }, (error: unknown) => console.error(error))
  }, [])
  return home
}

/** The folders matching `partialPath`, and the path they were completed for, which lags behind while they load. */
function useDirectoryCompletions(partialPath: string | null): { completions: string[]; completedPath: string | null } {
  const [result, setResult] = useState<{ completions: string[]; completedPath: string | null }>({ completions: [], completedPath: null })
  useEffect(() => {
    if (partialPath === null) return
    let cancelled = false
    void api.completeDirectory(partialPath).then((completions) => {
      if (!cancelled) setResult({ completions, completedPath: partialPath })
    })
    return () => {
      cancelled = true
    }
  }, [partialPath])
  return partialPath === null ? { completions: [], completedPath: null } : result
}
