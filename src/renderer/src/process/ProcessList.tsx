import { PlayIcon, RotateCwIcon, SquareIcon, XIcon } from 'lucide-react'
import type { ProcessInfo } from '../../../shared/process'
import { api } from '../api'
import { useProcesses } from '../processes'
import { useProject } from '../project-context'
import { ProcessPorts } from './ProcessPorts'
import { ProcessStatusDot } from './ProcessStatusDot'

/** The project's processes, including those agents started; hidden when there are none. */
export function ProcessList({ onOpen }: { onOpen: (process: ProcessInfo) => void }) {
  const project = useProject()
  const processes = useProcesses(project.id)
  if (processes.length === 0) return null

  return (
    <section aria-label="Processes" className="text-ui max-h-1/3 shrink-0 overflow-y-auto border-t py-1">
      <h2 className="text-muted-foreground px-3 py-1 text-xs font-medium">Processes</h2>
      <ul>
        {processes.map((process) => (
          <li key={process.id} className="group hover:bg-accent flex items-center pr-1">
            <button
              type="button"
              onClick={() => onOpen(process)}
              title={process.cwd ? `${process.command} (in ${process.cwd})` : process.command}
              className="flex h-[26px] min-w-0 flex-1 items-center gap-2 overflow-hidden pl-3 text-left"
            >
              <span className="flex w-2 shrink-0 justify-center">
                <ProcessStatusDot process={process} />
              </span>
              <span className={`truncate ${process.status === 'running' ? '' : 'text-muted-foreground'}`}>
                {process.command}
              </span>
              {/* Gives up its width long before the command does, which identifies the process. */}
              {process.cwd && <span className="text-muted-foreground min-w-0 shrink-[100] truncate text-xs">{process.cwd}</span>}
            </button>
            {process.ports.length > 0 && (
              <span className="flex shrink-0 gap-1.5 px-1">
                <ProcessPorts ports={process.ports} />
              </span>
            )}
            {/* Takes no room until wanted; keyboard focus in the row reveals it so tabbing reaches it. */}
            <span className="hidden shrink-0 group-hover:flex group-has-focus-visible:flex pointer-coarse:flex">
              {process.status === 'running' ? (
                <>
                  <RowButton label="Restart" command={process.command} onClick={() => api.restartProcess(project.id, process.id)}>
                    <RotateCwIcon className="size-3.5" />
                  </RowButton>
                  <RowButton label="Stop" command={process.command} onClick={() => api.stopProcess(project.id, process.id)}>
                    <SquareIcon className="size-3.5" />
                  </RowButton>
                </>
              ) : (
                <>
                  <RowButton label="Start" command={process.command} onClick={() => api.startProcess(project.id, process.task ? { task: process.task } : { command: process.command, cwd: process.cwd })}>
                    <PlayIcon className="size-3.5" />
                  </RowButton>
                  <RowButton label="Remove" command={process.command} onClick={() => api.removeProcess(project.id, process.id)}>
                    <XIcon className="size-3.5" />
                  </RowButton>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

type RowButtonProps = { label: string; command: string; onClick: () => Promise<unknown>; children: React.ReactNode }

function RowButton({ label, command, onClick, children }: RowButtonProps) {
  return (
    <button
      type="button"
      aria-label={`${label} ${command}`}
      title={label}
      onClick={() => void onClick().catch(console.error)}
      className="text-muted-foreground hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded"
    >
      {children}
    </button>
  )
}
