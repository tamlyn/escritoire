import { useCallback, useEffect, useRef, useState } from 'react'
import { type SessionTarget, sessionTarget } from '../../shared/agent'
import type { AppState } from '../../shared/api'
import { api, errorMessage, isDesktop, rememberActiveProject, subscribe } from './api'
import { AppMenu } from './AppMenu'
import { useIsCompact } from './phone/compact'
import { PhoneWorkspace } from './phone/PhoneWorkspace'
import { ActionPalette } from './ActionPalette'
import { useCommand } from './commands'
import { FilePalette } from './FilePalette'
import { openablePath, refreshProjectFiles } from './files'
import { ProjectMenu } from './ProjectMenu'
import { ProjectTiles } from './ProjectTiles'
import { ProjectWorkspace } from './ProjectWorkspace'
import type { ProjectWorkspaceHandle } from './workspace'
import { followNotifications, notificationSessionShown } from './remote/push'
import { saveEditors, UnsavedFileError } from './file/open-editors'
import { revealLine } from './file/reveal'
import { ProjectSearch, selectedEditorText } from './search/ProjectSearch'
import { isMac, shortcutLabel } from './shortcuts'

const switchProjectShortcut = { key: 'p', shift: true }
const openFolderShortcut = { key: 'o' }

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  // One at a time, so a palette's shortcut swaps to it from another.
  const [palette, setPalette] = useState<'projects' | 'files' | 'actions' | 'find' | null>(null)
  const [projectQuery, setProjectQuery] = useState('')
  const [folderError, setFolderError] = useState<string | null>(null)
  const [findSeed, setFindSeed] = useState<string | null>(null)
  const [pendingSession, setPendingSession] = useState<SessionTarget | null>(null)
  const workspaceRef = useRef<ProjectWorkspaceHandle>(null)
  const activeProjectId = state?.activeProjectId
  const compact = useIsCompact()

  useEffect(() => {
    // Pushes and replies arrive in the order main sent them, so whichever comes last is current.
    const unsubscribe = subscribe('stateChanged', setState)
    void api.getState().then(setState)
    return unsubscribe
  }, [])

  useEffect(() => {
    if (activeProjectId !== undefined) rememberActiveProject(activeProjectId)
  }, [activeProjectId])

  /**
   * Saves the active project's editors before its workspace closes. An edit
   * that can't be saved keeps the user in the project, on that file, whose
   * editor shows why.
   */
  const leaveProject = useCallback(async (): Promise<boolean> => {
    if (!activeProjectId) return true
    try {
      await saveEditors(activeProjectId)
      return true
    } catch (error) {
      if (error instanceof UnsavedFileError) workspaceRef.current?.openFile(error.path)
      return false
    }
  }, [activeProjectId])

  /** Switches to the session's project if need be, then shows the session there. */
  const goToSession = useCallback((session: SessionTarget) => {
    if (session.projectId === activeProjectId) return setPendingSession(session)
    void leaveProject().then(async (left) => {
      if (!left) return
      setPendingSession(session)
      await api.activateProject(session.projectId).then(setState)
    }).catch((error: unknown) => {
      console.error(error)
      setPendingSession(null)
    })
  }, [activeProjectId, leaveProject])

  useEffect(() => subscribe('focusSession', goToSession), [goToSession])
  useEffect(() => subscribe('openFile', ({ projectId, path }) => {
    if (projectId !== activeProjectId) return
    const project = state?.projects.find((p) => p.id === projectId)
    if (project) void openablePath(projectId, project.path, path).then((openable) => workspaceRef.current?.openFile(openable))
  }), [activeProjectId, state])
  useEffect(() => subscribe('openProcess', (process) => {
    if (process.projectId === activeProjectId) workspaceRef.current?.openProcess(process)
  }), [activeProjectId])
  useEffect(() => followNotifications(goToSession), [goToSession])

  const clearPendingSession = useCallback(() => {
    setPendingSession(null)
    notificationSessionShown()
  }, [])

  const showProjects = useCallback((query: string, error: string | null = null) => {
    setProjectQuery(query)
    setFolderError(error)
    setPalette('projects')
  }, [])

  useCommand({ id: 'actions', title: 'Search actions', shortcut: { key: 'a', shift: true }, inDialogs: true, run: () => setPalette('actions') })
  /** The system's folder picker on the desktop; in a browser, the projects menu's path completion. */
  const openFolder = useCallback(() => {
    if (!window.desktop) return showProjects('~/')
    void window.desktop.chooseFolder().then(async (path) => {
      if (!path) return
      if (!(await leaveProject())) return
      // In the projects menu, where the path can be corrected or tried again.
      await api.openProject(path).then(setState, (error: unknown) => showProjects(`${path}/`, errorMessage(error)))
    }).catch((error: unknown) => console.error(error))
  }, [showProjects, leaveProject])

  useEffect(() => subscribe('openFolder', ({ path }) => {
    void leaveProject().then(async (left) => {
      if (left) await api.openProject(path).then(setState, (error: unknown) => showProjects(`${path}/`, errorMessage(error)))
    })
  }), [leaveProject, showProjects])

  useCommand({ id: 'open-folder', title: 'Open folder', shortcut: openFolderShortcut, inDialogs: true, run: openFolder })
  useCommand({ id: 'switch-project', title: 'Switch project', shortcut: switchProjectShortcut, inDialogs: true, run: () => showProjects('') })
  useCommand({
    id: 'open-file',
    title: 'Open file',
    shortcut: { key: 'o', shift: true },
    inDialogs: true,
    run: () => {
      if (activeProjectId) setPalette('files')
    },
  })

  // As JetBrains synchronises on frame activation: whatever the watcher missed is caught on coming back.
  useEffect(() => {
    if (!activeProjectId) return
    const refresh = () => refreshProjectFiles(activeProjectId)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [activeProjectId])
  useCommand({
    id: 'refresh-files',
    title: 'Refresh files and git status',
    run: () => {
      if (activeProjectId) refreshProjectFiles(activeProjectId)
    },
  })

  useCommand({
    id: 'find-in-files',
    title: 'Find in files',
    shortcut: { key: 'f', shift: true },
    inDialogs: true,
    run: () => {
      if (!activeProjectId) return
      setFindSeed(selectedEditorText())
      setPalette('find')
    },
  })

  if (!state) return null

  /** Calls main, first saving the active project's edits if the call leaves it. */
  const changeProjects = async (leaves: boolean, call: () => Promise<AppState>) => {
    if (!leaves || (await leaveProject())) setState(await call())
  }
  const activateProject = (id: string) => void changeProjects(id !== activeProjectId, () => api.activateProject(id))
  const closeProject = (id: string) => void changeProjects(id === activeProjectId, () => api.closeProject(id))

  const activeProject = state.projects.find((p) => p.id === state.activeProjectId)

  return (
    <div className="flex h-full flex-col">
      <header
        className={`bg-chrome text-ui flex h-10 shrink-0 items-center gap-0.5 border-b px-2 [-webkit-app-region:drag] compact:box-content compact:pt-[env(safe-area-inset-top)] ${isDesktop && isMac ? 'pl-20' : ''}`}
        // Clear of the window controls drawn over the header on Windows and Linux.
        style={isDesktop ? { paddingRight: 'calc(100% - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100%) + 0.5rem)' } : undefined}
      >
        <AppMenu />
        <ProjectMenu
          state={state}
          compact={compact}
          open={palette === 'projects'}
          onOpenChange={(open) => (open ? showProjects('') : setPalette(null))}
          query={projectQuery}
          onQueryChange={setProjectQuery}
          openFolderShortcut={shortcutLabel(openFolderShortcut)}
          onOpenFolder={openFolder}
          folderError={folderError}
          onOpenPath={(path) => changeProjects(true, () => api.openProject(path))}
          onCreatePath={(path) => changeProjects(true, () => api.createProject(path))}
          onActivate={activateProject}
          onClose={closeProject}
          onRemove={(id) => void changeProjects(id === activeProjectId, () => api.removeProject(id))}
          onSelectSession={(s) => goToSession(sessionTarget(s))}
        />
        {!compact && (
          <>
            <div className="bg-border mx-1.5 h-4 w-px shrink-0" />
            <ProjectTiles state={state} onActivate={activateProject} onClose={closeProject} />
          </>
        )}
      </header>
      <main className="min-h-0 flex-1">
        {activeProject && compact ? (
          <PhoneWorkspace
            key={activeProject.id}
            project={activeProject}
            pendingSession={pendingSession}
            onPendingSessionShown={clearPendingSession}
            ref={workspaceRef}
          />
        ) : activeProject ? (
          <ProjectWorkspace
            key={activeProject.id}
            project={activeProject}
            pendingSession={pendingSession}
            onPendingSessionShown={clearPendingSession}
            ref={workspaceRef}
          />
        ) : (
          <div className="text-muted-foreground flex h-full items-center justify-center">
            {compact ? 'Tap No project to open one' : `Press ${shortcutLabel(openFolderShortcut)} to open a folder`}
          </div>
        )}
      </main>
      <FilePalette
        project={activeProject}
        open={palette === 'files'}
        onOpenChange={(open) => setPalette(open ? 'files' : null)}
        onOpenFile={(path) => workspaceRef.current?.openFile(path)}
      />
      <ActionPalette open={palette === 'actions'} onOpenChange={(open) => setPalette(open ? 'actions' : null)} />
      {activeProject && (
        <ProjectSearch
          projectId={activeProject.id}
          open={palette === 'find'}
          seed={findSeed}
          onOpenChange={(open) => setPalette(open ? 'find' : null)}
          onOpenResult={({ path, match }) => {
            workspaceRef.current?.openFile(path)
            // After the tab is shown, so an editor that was already open can scroll.
            requestAnimationFrame(() => revealLine(activeProject.id, path, match.line, match))
          }}
        />
      )}
    </div>
  )
}
