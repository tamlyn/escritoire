import { FileDiffIcon, GitCommitHorizontalIcon, PlusIcon, XIcon } from 'lucide-react'
import { type DragEvent, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  Group,
  normalizeWorkspaceModel,
  Panel,
  Separator,
  TabCloseButton,
  Workspace,
  type WorkspaceClassNames,
  type WorkspaceImperativeHandle,
  type WorkspaceModel,
  type WorkspaceModelInput,
  type WorkspaceNode,
  useDefaultLayout,
  useParentTabset,
  useParentWorkspace,
  usePanelRef,
  useWorkspaceRef,
} from 'react-resizable-panels'
import { api } from './api'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from './components/ui/context-menu'
import { CopyPathItems } from './CopyPathItems'
import { saveEditors } from './file/open-editors'
import { useMenuActions } from './menu-actions'
import { FileTree } from './FileTree'
import { dropTab, newTabDragType, startNewTabDrag, tabPlacement } from './tab-drop'
import { FileActionsProvider, RevealInTreeItem, RevertChangesItem, useFileActions } from './file-actions'
import { diffSide } from './git/DiffTab'
import { GitStatusRow } from './git/GitStatusRow'
import { tabsetsIn } from './layout-tree'
import { ProjectContext, useProject } from './project-context'
import { SessionIndicator } from './session/SessionIndicator'
import { confirmCloseSession, useSessionSummary } from './sessions'
import { useCommand } from './commands'
import { shortcutLabel } from './shortcuts'
import { ProcessList } from './process/ProcessList'
import { ProcessStatusDot } from './process/ProcessStatusDot'
import { useProcess } from './processes'
import { createStartingTab } from './NewTabPage'
import { RememberFocus } from './RememberFocus'
import { TabErrorBoundary } from './TabErrorBoundary'
import {
  createDiffTab,
  createEmptyTab,
  createFileTab,
  createGitTab,
  createProcessTab,
  createSessionTab,
  createTerminalTab,
  type Tab,
  type TabData,
} from './tabs'
import { TabContent } from './TabContent'
import type { WorkspaceProps } from './workspace'

const newTabShortcut = { key: 't' }

const emptyModel: WorkspaceModelInput<TabData> = {
  version: 1,
  root: { type: 'tabset', tabs: [] },
}

/**
 * The file tree and tab area of one project. Mounted only while its project is
 * active; the tab layout is loaded on mount and saved on every change.
 */
export function ProjectWorkspace({ project, pendingSession, onPendingSessionShown, ref }: WorkspaceProps) {
  const [model, setModel] = useState<WorkspaceModelInput<TabData> | null>(null)
  const workspaceRef = useWorkspaceRef<TabData>()
  const workspaceElement = useRef<HTMLDivElement>(null)
  const [tabDrop, setTabDrop] = useState<ReturnType<typeof tabPlacement>>()
  const openFile = (path: string) => workspaceRef.current?.addTab(createFileTab(path))
  useImperativeHandle(ref, () => ({
    openFile,
    openProcess: (process) => workspaceRef.current?.addTab(createProcessTab(process)),
  }), [workspaceRef])
  const openTabs = useRef(new Map<string, TabData>())
  const sidebarRef = usePanelRef()
  // A new object each time, so revealing the same file again scrolls to it again.
  const [revealed, setRevealed] = useState<{ path: string } | null>(null)
  const revealInTree = (path: string) => {
    sidebarRef.current?.expand()
    setRevealed({ path })
  }
  // The sidebar's width is shared by all projects.
  const sidebarLayout = useDefaultLayout({ id: 'sidebar', storage: localStorage })

  useEffect(() => {
    let cancelled = false
    void api.loadLayout(project.id).then((saved) => {
      if (cancelled) return
      const normalized = normalizeWorkspaceModel<TabData>(saved)
      openTabs.current = normalized ? tabsIn(normalized) : new Map()
      setModel(normalized ?? emptyModel)
    })
    return () => {
      cancelled = true
    }
  }, [project.id])

  // Runs after the workspace has mounted, so its handle is set. Session tabs
  // have stable ids, so this selects an open tab or adds a missing one.
  useEffect(() => {
    if (!model || pendingSession?.projectId !== project.id) return
    workspaceRef.current?.addTab(createSessionTab(pendingSession.pointer, pendingSession.title))
    onPendingSessionShown()
  }, [model, pendingSession, project.id, workspaceRef, onPendingSessionShown])

  /** The tabset the user is in. */
  function currentTabset() {
    const workspace = workspaceRef.current
    if (!workspace) return undefined
    // Tab content isn't inside its tabset in the React tree, so focusing it
    // doesn't make the tabset active; the DOM knows where focus is.
    const focused = document.activeElement?.closest<HTMLElement>('[data-tabset-id]')?.dataset.tabsetId
    const tabsets = [...tabsetsIn(workspace.getModel())]
    const id = focused ?? workspace.getActiveTabsetId()
    return tabsets.find((t) => t.id === id) ?? tabsets[0]
  }

  function selectAdjacentTab(step: 1 | -1) {
    const tabset = currentTabset()
    if (!tabset || tabset.tabs.length < 2) return
    const index = tabset.tabs.findIndex((tab) => tab.id === tabset.selectedId)
    workspaceRef.current?.selectTab(tabset.tabs[(index + step + tabset.tabs.length) % tabset.tabs.length]!.id)
  }

  useCommand({ id: 'new-tab', title: 'New tab', shortcut: newTabShortcut, run: () => workspaceRef.current?.addTab(createEmptyTab()) })
  useCommand({
    id: 'close-tab',
    title: 'Close tab',
    shortcut: { key: 'w' },
    run: () => {
      const tabset = currentTabset()
      const selected = tabset?.tabs.find((tab) => tab.id === tabset.selectedId)
      if (selected && workspaceRef.current) void closeTab(workspaceRef.current, project.id, selected.id, selected.data)
    },
  })
  useCommand({ id: 'next-tab', title: 'Next tab', shortcut: { key: 'BracketRight', shift: true }, run: () => selectAdjacentTab(1) })
  useCommand({ id: 'previous-tab', title: 'Previous tab', shortcut: { key: 'BracketLeft', shift: true }, run: () => selectAdjacentTab(-1) })
  useCommand({
    id: 'toggle-sidebar',
    title: 'Show or hide the sidebar',
    shortcut: { key: 'b' },
    run: () => {
      const sidebar = sidebarRef.current
      if (sidebar?.isCollapsed()) sidebar.expand()
      else sidebar?.collapse()
    },
  })
  useCommand({ id: 'new-claude-session', title: 'New Claude session', run: () => workspaceRef.current?.addTab(createStartingTab('claude')) })
  useCommand({ id: 'new-codex-session', title: 'New Codex session', run: () => workspaceRef.current?.addTab(createStartingTab('codex')) })
  useCommand({ id: 'new-deepseek-session', title: 'New DeepSeek session', run: () => workspaceRef.current?.addTab(createStartingTab('deepseek')) })
  useCommand({ id: 'new-terminal', title: 'New terminal', run: () => workspaceRef.current?.addTab(createTerminalTab()) })
  useCommand({ id: 'git', title: 'Show git history', run: () => workspaceRef.current?.addTab(createGitTab()) })

  const stopTabDrag = () => setTabDrop(undefined)

  function tabDrag(event: DragEvent<HTMLDivElement>, dropping: boolean) {
    const workspace = workspaceRef.current
    const element = workspaceElement.current
    if (!workspace || !element || !event.dataTransfer.types.includes(newTabDragType)) return
    const placement = event.target instanceof Element
      ? tabPlacement(workspace, element, event.target, event.clientX, event.clientY)
      : undefined
    event.preventDefault()
    event.stopPropagation()
    if (dropping) {
      stopTabDrag()
      if (placement) dropTab(workspace, JSON.parse(event.dataTransfer.getData(newTabDragType)) as Tab, placement.target)
    } else {
      setTabDrop(placement)
      event.dataTransfer.dropEffect = placement ? 'copy' : 'none'
    }
  }

  if (!model) return null

  return (
    <ProjectContext.Provider value={project}>
      <FileActionsProvider workspaceRef={workspaceRef} openFile={openFile} revealInTree={revealInTree}>
        <NewFileCommand />
        <Group
          orientation="horizontal"
          className="h-full"
          defaultLayout={sidebarLayout.defaultLayout}
          onLayoutChanged={sidebarLayout.onLayoutChanged}
        >
          <Panel
            id="files"
            panelRef={sidebarRef}
            defaultSize={260}
            minSize={160}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            className="bg-chrome"
          >
            <div className="flex h-full flex-col">
              <div className="min-h-0 flex-1">
                <FileTree
                  onOpenFile={openFile}
                  revealed={revealed}
                  onRevealed={() => setRevealed(null)}
                  drag={{
                    onDragStart: (event, path) => startNewTabDrag(event, createFileTab(path)),
                    onDragEnd: stopTabDrag,
                  }}
                  onOpenDiff={(request) => workspaceRef.current?.addTab(createDiffTab(request))}
                />
              </div>
              <ProcessList onOpen={(process) => workspaceRef.current?.addTab(createProcessTab(process))} />
              <GitStatusRow onOpen={() => workspaceRef.current?.addTab(createGitTab())} />
            </div>
          </Panel>
          {renderSeparator()}
          <Panel id="tabs">
            <div
              className="relative size-full"
              onDragOverCapture={(event) => tabDrag(event, false)}
              onDropCapture={(event) => tabDrag(event, true)}
              onDragLeave={(event) => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) stopTabDrag()
              }}
              onDragEnd={stopTabDrag}
            >
              <Workspace<TabData>
                elementRef={workspaceElement}
                className="h-full"
                classNames={classNames}
                defaultModel={model}
                workspaceRef={workspaceRef}
                onModelChanged={(changed) => {
                  void api.saveLayout(project.id, changed)
                  // Closing a tab releases what it runs. Unmounting isn't the signal,
                  // since switching projects unmounts every tab.
                  const tabs = tabsIn(changed)
                  for (const [id, data] of openTabs.current) {
                    if (!tabs.has(id)) release(project.id, id, data)
                  }
                  openTabs.current = tabs
                }}
                renderTabContent={renderTabContent}
                renderTab={renderTab}
                renderTabsetToolbar={renderToolbar}
                renderSeparator={renderSeparator}
                renderEmptyTabset={renderEmpty}
                tabRemovalSelectionBehavior="recent"
              />
              {tabDrop && workspaceElement.current && (
                <div
                  aria-hidden
                  className="border-ring/60 bg-ring/20 pointer-events-none absolute z-20 rounded-sm border"
                  style={{
                    left: tabDrop.area.left - workspaceElement.current.getBoundingClientRect().left,
                    top: tabDrop.area.top - workspaceElement.current.getBoundingClientRect().top,
                    width: tabDrop.area.width,
                    height: tabDrop.area.height,
                  }}
                />
              )}
            </div>
          </Panel>
        </Group>
      </FileActionsProvider>
    </ProjectContext.Provider>
  )
}

function NewFileCommand() {
  const actions = useFileActions()
  useCommand({ id: 'new-file', title: 'New file', shortcut: { key: 'n' }, run: () => actions.newFile('') })
  return null
}

function tabsIn(model: WorkspaceModel<TabData>): Map<string, TabData> {
  return new Map([...tabsetsIn(model)].flatMap((tabset) => tabset.tabs.map((tab) => [tab.id, tab.data] as const)))
}

/** Whether closing a tab of this kind needs `closeTab` rather than the library's own close. */
type Workspace = WorkspaceImperativeHandle<TabData>

const closesItself = (data: TabData) => data.kind !== 'session' && data.kind !== 'file'

/**
 * Closes a tab the user closed, unless they keep a working session, or its
 * file can't be saved, which the editor shows.
 */
async function closeTab(workspace: Workspace, projectId: string, tabId: string, data: TabData): Promise<void> {
  if (data.kind === 'session' && !confirmCloseSession(data.agentSessionId)) return
  if (data.kind === 'file') {
    try {
      await saveEditors(projectId, data.path)
    } catch {
      workspace.selectTab(tabId)
      return
    }
  }
  workspace.closeTab(tabId)
}

function release(projectId: string, tabId: string, data: TabData): void {
  if (data.kind === 'session') void api.closeSession({ agent: data.agent, agentSessionId: data.agentSessionId })
  else if (data.kind === 'terminal') void api.closeTerminal(projectId, tabId)
}

const classNames: WorkspaceClassNames = {
  tabset: 'flex h-full flex-col',
  header: 'relative isolate flex min-h-9 shrink-0 bg-chrome border-b',
  // The tab list is only as wide as its tabs, so the new tab button follows
  // them. Its pseudo-element fills the header behind them, since the library
  // takes drops and tabset drags only on the tab list.
  tabList: 'flex min-w-0 flex-wrap after:absolute after:inset-0 after:-z-10',
  tabPanels: 'relative min-h-0 flex-1 bg-background',
  tabContent: 'h-full',
  toolbar: 'flex h-9 items-center px-1',
  dropIndicator: 'rounded-md border border-ring/60 bg-ring/15 transition-[inset] duration-150',
  dragPreview: 'rounded-md bg-popover px-3 py-1.5 shadow-lg',
}

function renderTabContent(tab: Tab) {
  return (
    <TabErrorBoundary>
      <RememberFocus>
        <TabContent tab={tab} />
      </RememberFocus>
    </TabErrorBoundary>
  )
}

function renderTab(tab: Tab, props: React.HTMLAttributes<HTMLElement>) {
  return <TabHeader tab={tab} props={props} />
}

function TabHeader({ tab, props }: { tab: Tab; props: React.HTMLAttributes<HTMLElement> }) {
  const workspace = useParentWorkspace<TabData>()
  const project = useProject()
  const path = tab.data.kind === 'file' || tab.data.kind === 'diff' ? tab.data.path : null
  const menu = useMenuActions()
  const header = (
    <div
      {...props}
      onMouseUp={(event) => {
        props.onMouseUp?.(event)
        // On Linux a middle click pastes the primary selection, into whichever editor the close focuses.
        if (event.button === 1) event.preventDefault()
      }}
      onAuxClick={(event) => {
        props.onAuxClick?.(event)
        if (event.button === 1 && workspace) void closeTab(workspace, project.id, tab.id, tab.data)
      }}
      onKeyDown={(event) => {
        if ((event.key === 'Delete' || event.key === 'Backspace') && event.target === event.currentTarget && !closesItself(tab.data)) {
          event.preventDefault()
          if (workspace) void closeTab(workspace, project.id, tab.id, tab.data)
          return
        }
        props.onKeyDown?.(event)
      }}
      className={`${props.className ?? ''} group relative before:absolute before:inset-y-1.5 before:hidden before:w-0.5 before:rounded-full before:bg-ring data-[drop-before]:before:-left-px data-[drop-before]:before:block data-[drop-after]:before:-right-px data-[drop-after]:before:block text-muted-foreground hover:text-foreground data-[tab-selected]:bg-background data-[tab-selected]:text-foreground text-ui flex h-9 max-w-56 cursor-default items-center gap-1.5 border-r pr-1 pl-3 data-[tab-selected]:-mb-px data-[tab-selected]:h-[37px] data-[tab-selected]:font-medium`}
    >
      {tab.data.kind === 'session' ? (
        <SessionTabLabel tab={tab} agentSessionId={tab.data.agentSessionId} />
      ) : tab.data.kind === 'file' ? (
        <span className="truncate" title={tab.data.path}>
          {tab.title}
        </span>
      ) : tab.data.kind === 'process' ? (
        <ProcessTabLabel tab={tab} processId={tab.data.processId} />
      ) : tab.data.kind === 'diff' ? (
        <>
          <FileDiffIcon aria-label="Changes in" className="text-muted-foreground size-3.5 shrink-0" />
          <span className="truncate" title={`${tab.data.path} (${diffSide(tab.data).toLowerCase()})`}>
            {tab.title}
          </span>
        </>
      ) : tab.data.kind === 'commit' ? (
        <>
          <GitCommitHorizontalIcon aria-label="Commit" className="text-muted-foreground size-3.5 shrink-0" />
          <span className="truncate font-mono text-xs" title={tab.data.hash}>
            {tab.title}
          </span>
        </>
      ) : (
        <span className="truncate">{tab.title}</span>
      )}
      <TabCloseButton
        onClick={(event) => {
          if (closesItself(tab.data)) return
          event.preventDefault()
          if (workspace) void closeTab(workspace, project.id, tab.id, tab.data)
        }}
        className="hover:bg-accent invisible flex size-5 items-center justify-center rounded group-hover:visible group-data-[tab-selected]:visible">
        <XIcon className="size-3.5" />
      </TabCloseButton>
    </div>
  )
  if (path === null) return header
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{header}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={menu.onCloseAutoFocus}>
        {tab.data.kind === 'file' && <RevealInTreeItem path={path} menu={menu} />}
        {tab.data.kind === 'file' && <RevertChangesItem path={path} />}
        <CopyPathItems path={path} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

function SessionTabLabel({ tab, agentSessionId }: { tab: Tab; agentSessionId: string }) {
  const summary = useSessionSummary(agentSessionId)
  return (
    <>
      <SessionIndicator summary={summary} />
      <span className="truncate">{summary?.title || tab.title}</span>
    </>
  )
}

function ProcessTabLabel({ tab, processId }: { tab: Tab; processId: string }) {
  const process = useProcess(processId)
  return (
    <>
      {process && <ProcessStatusDot process={process} />}
      <span className="truncate font-mono text-xs">{tab.title}</span>
    </>
  )
}

function renderToolbar() {
  return <NewTabButton />
}

function NewTabButton() {
  const tabset = useParentTabset<TabData>()
  return (
    <button
      type="button"
      title={`New tab (${shortcutLabel(newTabShortcut)}), or drag to place it`}
      className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-6 items-center justify-center rounded"
      onClick={() => tabset?.addTab(createEmptyTab())}
      draggable
      onDragStart={(event) => startNewTabDrag(event, createEmptyTab())}
    >
      <PlusIcon className="size-4" />
    </button>
  )
}

function renderSeparator() {
  return <Separator className="bg-border aria-[orientation=horizontal]:h-px aria-[orientation=vertical]:w-px data-[separator=hover]:bg-ring data-[separator=active]:bg-ring" />
}

function renderEmpty() {
  return (
    <div className="text-muted-foreground flex h-full items-center justify-center">
      Press {shortcutLabel(newTabShortcut)} to open a tab
    </div>
  )
}
