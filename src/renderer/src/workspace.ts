import type { Ref } from 'react'
import type { SessionTarget } from '../../shared/agent'
import type { Project } from '../../shared/api'
import type { ProcessInfo } from '../../shared/process'

/** What the rest of the window can do in the active project's workspace. */
export type ProjectWorkspaceHandle = { openFile: (path: string) => void; openProcess: (process: ProcessInfo) => void }

/** What the window gives the active project's workspace, the desktop's tabs or the phone's screens. */
export type WorkspaceProps = {
  project: Project
  /** A session to show once the project's workspace has loaded. */
  pendingSession: SessionTarget | null
  onPendingSessionShown: () => void
  ref?: Ref<ProjectWorkspaceHandle>
}
