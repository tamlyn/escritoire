import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AppState, Project } from '../../shared/api'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from './components/ui/context-menu'
import { projectActivity } from './project-activity'
import { tiledProjects, type TileStatus, tileStatus } from './project-menu'
import { statusDotColors } from './session/status-dot-colors'
import { useSessionSummaries } from './sessions'

const gap = 2

type Props = {
  state: AppState
  onActivate: (projectId: string) => void
  onClose: (projectId: string) => void
}

/** A tile for each open project that fits in the title bar, to switch with one click. */
export function ProjectTiles({ state, onActivate, onClose }: Props) {
  const summaries = useSessionSummaries()
  const activity = useMemo(() => projectActivity(summaries, []), [summaries])
  const open = state.projects.filter((p) => p.isOpen)
  const statusOf = (project: Project) => tileStatus(activity.get(project.id))
  const rowRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(Infinity)
  const [widths, setWidths] = useState(new Map<string, number>())

  useLayoutEffect(() => {
    const row = rowRef.current!
    setAvailable(row.clientWidth)
    const observer = new ResizeObserver(() => setAvailable(row.clientWidth))
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  // Every tile is drawn, unseen, to know how wide it would be.
  const measured = open.map((p) => `${p.id}:${p.name}:${statusOf(p)}`).join('\n')
  useLayoutEffect(() => {
    const tiles = [...measureRef.current!.children] as HTMLElement[]
    setWidths(new Map(tiles.map((tile) => [tile.dataset.id!, tile.offsetWidth])))
  }, [measured])

  const tiled = tiledProjects(state, (p) => widths.get(p.id) ?? 0, available, gap)

  return (
    <div ref={rowRef} className="relative flex min-w-0 flex-1 overflow-hidden" style={{ gap }}>
      {tiled.map((project) => (
        <ContextMenu key={project.id}>
          <ContextMenuTrigger asChild>
            <Tile
              project={project}
              status={statusOf(project)}
              current={project.id === state.activeProjectId}
              aria-current={project.id === state.activeProjectId ? 'page' : undefined}
              onClick={() => project.id !== state.activeProjectId && onActivate(project.id)}
            />
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => onClose(project.id)}>Close project</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
      <div ref={measureRef} aria-hidden inert className="invisible absolute flex">
        {/* As the current tile, whose heavier text is the widest a tile gets. */}
        {open.map((project) => <Tile key={project.id} project={project} status={statusOf(project)} current />)}
      </div>
    </div>
  )
}

const statusLabels: Record<TileStatus, string> = { waiting: 'Waiting for input', unread: 'Unread', working: 'Working' }

type TileProps = React.ComponentProps<'button'> & { project: Project; status: TileStatus | null; current: boolean }

function Tile({ project, status, current, ...props }: TileProps) {
  return (
    <button
      type="button"
      data-id={project.id}
      title={project.path}
      className={`flex h-7 max-w-40 shrink-0 items-center gap-1.5 rounded-md px-2.5 whitespace-nowrap [-webkit-app-region:no-drag] ${
        current ? 'bg-background text-foreground ring-border font-medium ring-1' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
      }`}
      {...props}
    >
      {status && (
        <span
          role="img"
          aria-label={statusLabels[status]}
          className={`size-1.5 shrink-0 rounded-full ${status === 'working' ? 'bg-primary animate-live' : statusDotColors[status]}`}
        />
      )}
      <span className="truncate">{project.name}</span>
    </button>
  )
}
