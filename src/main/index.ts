import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron'
import icon from '../../build/icon.png?asset'
import { type Api, type AppState, apiMethods } from '../shared/api'
import type { ApiConnection } from '../shared/api-client'
import { codexAdapter } from './agents/codex'
import { createClaudeAdapter } from './agents/claude'
import { ApiServer, type Connection, tokensMatch } from './api-server'
import { type Client, Clients, type ScreenHost } from './clients'
import {
  gitBlame,
  gitCommit,
  gitDiff,
  gitFiles,
  gitHeadText,
  gitHistory,
  gitPull,
  gitPush,
  gitSummary,
  gitSwitch,
  GitWatcher,
} from './git'
import { IdeServer } from './ide-server'
import { registerSupervisorTools } from './ide-tools'
import { DesktopAttention } from './desktop-attention'
import { completeDirectory } from './paths'
import { ProjectFiles } from './project-files'
import { ProjectLifecycle } from './project-lifecycle'
import { ProjectSearchRunner } from './project-search-runner'
import { FileLists } from './file-lists'
import { ProjectStore } from './project-store'
import { SessionManager } from './session-manager'
import { SessionStore } from './session-store'
import { SettingDefaults } from './setting-defaults'
import { watchPresence } from './presence'
import type { PushSubscription } from '../shared/remote'
import { PushSender } from './push'
import { PushAttention } from './push-attention'
import { RemoteAccess } from './remote-access'
import { TailscaleCli } from './tailscale'
import { loadShellEnv } from './shell-env'
import { Supervisor } from './supervisor'
import { ConnectionStore } from './sql/connection-store'
import { Databases } from './sql/databases'
import { separatePassword } from './sql/pgpass'
import { installCli } from './cli/install'
import { Terminals } from './terminals'
import { Work } from './work'

type Services = {
  clients: Clients
  remote: RemoteAccess
  push: PushSender
  projects: ProjectStore
  sessions: SessionManager
  lifecycle: ProjectLifecycle
  files: ProjectFiles
  fileLists: FileLists
  projectSearch: ProjectSearchRunner
  terminals: Terminals
  supervisor: Supervisor
  connections: ConnectionStore
  databases: Databases
}

/** The API as one client sees it. */
function createApi(client: Client, { clients, remote, push, projects, sessions, lifecycle, files, fileLists, projectSearch, terminals, supervisor, connections, databases }: Services): Api {
  const activate = async (change: () => Promise<AppState>) => clients.activate(client, await change())
  const listProjectFiles = (projectId: string) => fileLists.get(projectId)
  // Each keystroke searches again, so a client's earlier search is abandoned.
  let search: AbortController | null = null
  const terminalHost: ScreenHost = {
    attach: (projectId, terminalId, size) => terminals.attach(projectId, terminalId, size),
    detach: (terminalId) => terminals.detach(terminalId),
    write: (_projectId, terminalId, data) => terminals.write(terminalId, data),
    resize: (_projectId, terminalId, size) => terminals.resize(terminalId, size),
  }
  const processHost: ScreenHost = {
    attach: (projectId, processId, size) => supervisor.attach(projectId, processId, size),
    detach: (processId) => supervisor.detach(processId),
    write: (projectId, processId, data) => supervisor.write(projectId, processId, data),
    resize: (projectId, processId, size) => supervisor.resize(projectId, processId, size),
  }
  return {
    getState: async () => clients.state(client, projects.getState()),
    openProject: (path) => activate(() => projects.openProject(path)),
    activateProject: (id) => activate(() => projects.activateProject(id)),
    closeProject: async (id) => clients.projectsChanged(await lifecycle.close(id), client),
    removeProject: async (id) => clients.projectsChanged(await lifecycle.remove(id), client),
    loadLayout: (projectId) => projects.loadLayout(projectId),
    saveLayout: (projectId, layout) => projects.saveLayout(projectId, layout),
    completeDirectory,
    homeDirectory: async () => homedir(),
    listPastSessions: (projectId) => sessions.listPastSessions(projectId),
    createSession: (projectId, agent) => sessions.createSession(projectId, agent),
    openSession: (projectId, session) => clients.openSession(client, projectId, session),
    closeSessionView: async (session) => clients.closeSessionView(client, session),
    sendMessage: async (session, input) => sessions.sendMessage(session, input),
    scheduleMessage: async (session, input, sendAt) => sessions.scheduleMessage(session, input, sendAt),
    editMessage: (session, itemId, input) => sessions.editMessage(session, itemId, input),
    continueInNewSession: (session) => sessions.continueInNewSession(session),
    editQueuedMessage: async (session, id, text) => sessions.editQueuedMessage(session, id, text),
    cancelQueuedMessage: async (session, id) => sessions.cancelQueuedMessage(session, id),
    setQueuedMessageHeld: async (session, id, held) => clients.setQueuedMessageHeld(client, session, id, held),
    interrupt: (session) => sessions.interrupt(session),
    getSettingChoices: (projectId, agent) => sessions.settingChoices(projectId, agent),
    listCommands: (projectId, agent) => sessions.listCommands(projectId, agent),
    changeSessionSettings: (session, settings, asDefault) => sessions.changeSettings(session, settings, asDefault),
    stopTask: (session, taskId) => sessions.stopTask(session, taskId),
    refreshUsage: (session) => sessions.refreshUsage(session),
    rewarmSession: async (session) => sessions.rewarm(session),
    respond: async (session, requestId, response) => sessions.respond(session, requestId, response),
    saveDraft: async (session, draft) => sessions.saveDraft(session, draft),
    setSessionVisible: async (session, visible) => clients.setSessionVisible(client, session, visible),
    closeSession: async (session) => clients.closeSession(client, session),
    listDirectory: (projectId, path) => files.listDirectory(projectId, path),
    readFile: (projectId, path) => files.readFile(projectId, path),
    writeFile: async (projectId, path, text, expected) => {
      const result = await files.writeFile(projectId, path, text, expected)
      // The watcher ignores the IDE's own writes, but other clients may have the file open.
      if (result === 'saved') clients.sendToOthers(client, 'filesChanged', { projectId, paths: [path] })
      return result
    },
    createFile: (projectId, path) => files.createFile(projectId, path),
    createScratchFile: (projectId, extension) => files.createScratchFile(projectId, extension),
    renameFile: async (projectId, from, to) => {
      await files.rename(projectId, from, to)
      // The file has moved, so the rename succeeded even if its SQL connection is forgotten.
      await connections.moveFiles(projects.getProject(projectId).id, from, to).catch(console.error)
    },
    deleteFile: (projectId, path) => files.delete(projectId, path),
    listProjectFiles,
    projectFilePath: (projectId, path) => files.projectPathOf(projectId, path),
    searchProject: async (projectId, query) => {
      search?.abort()
      const controller = (search = new AbortController())
      return projectSearch.search(projects.getProject(projectId).path, await listProjectFiles(projectId), query, controller.signal)
    },
    attachTerminal: (projectId, terminalId, size) => clients.attachScreen(client, terminalHost, projectId, terminalId, size),
    detachTerminal: async (terminalId) => clients.detachScreen(client, terminalId),
    writeTerminal: async (terminalId, data) => clients.writeScreen(client, terminalId, data),
    resizeTerminal: async (terminalId, size) => clients.resizeScreen(client, terminalId, size),
    closeTerminal: async (projectId, terminalId) => {
      clients.screenClosed(terminalId)
      await terminals.close(projectId, terminalId)
    },
    listProcesses: async () => supervisor.list(),
    startProcess: async (projectId, spec) => (await supervisor.start(projectId, spec)).process,
    stopProcess: (projectId, processId) => supervisor.stop(projectId, processId),
    restartProcess: async (projectId, processId) => void (await supervisor.restart(projectId, processId)),
    removeProcess: async (projectId, processId) => {
      supervisor.remove(projectId, processId)
      clients.screenClosed(processId)
    },
    attachProcess: (projectId, processId, size) => clients.attachScreen(client, processHost, projectId, processId, size),
    detachProcess: async (processId) => clients.detachScreen(client, processId),
    writeProcess: async (_projectId, processId, data) => clients.writeScreen(client, processId, data),
    resizeProcess: async (_projectId, processId, size) => clients.resizeScreen(client, processId, size),
    getGitSummary: (projectId) => gitSummary(projects.getProject(projectId).path),
    getGitDiff: (projectId, request) =>
      gitDiff(projects.getProject(projectId).path, request, (path) => files.readFile(projectId, path)),
    getGitHistory: (projectId) => gitHistory(projects.getProject(projectId).path),
    getGitCommit: (projectId, hash) => gitCommit(projects.getProject(projectId).path, hash),
    getGitBlame: (projectId, path, text) => gitBlame(projects.getProject(projectId).path, path, text),
    getGitHeadText: (projectId, path) => gitHeadText(projects.getProject(projectId).path, path),
    switchGitBranch: (projectId, branch) => gitSwitch(projects.getProject(projectId).path, branch),
    pullGit: (projectId) => gitPull(projects.getProject(projectId).path),
    pushGit: (projectId) => gitPush(projects.getProject(projectId).path),
    listConnections: (projectId) => connections.get(projects.getProject(projectId).id),
    saveConnection: async (projectId, connection) => {
      const password = connection.type === 'postgres' ? separatePassword(connection.url) : undefined
      if (connection.type === 'postgres' && password) connection = { ...connection, url: password.url }
      const saved = await connections.save(projects.getProject(projectId).id, connection)
      await password?.save()
      await databases.closeConnection(projectId, connection.id)
      return saved
    },
    deleteConnection: async (projectId, connectionId) => {
      await databases.closeConnection(projectId, connectionId)
      return connections.delete(projects.getProject(projectId).id, connectionId)
    },
    setFileConnection: (projectId, path, connectionId) =>
      connections.setFileConnection(projects.getProject(projectId).id, path, connectionId),
    runSql: (projectId, connectionId, runId, statements) =>
      databases.run(projects.getProject(projectId).id, connectionId, runId, statements),
    cancelSql: (runId) => databases.cancel(runId),
    // Otherwise a paired device could pair others, which would outlive revoking it.
    getRemoteAccess: async () => desktopOnly(client, () => {
      void remote.checkTailscale()
      return remote.state()
    }),
    changeRemoteAccess: async (settings) => desktopOnly(client, () => remote.configure(settings)),
    startPairing: async () => desktopOnly(client, () => remote.startPairing()),
    revokeDevice: async (deviceId) => desktopOnly(client, () => remote.revoke(deviceId)),
    publishRemoteAccess: async () => desktopOnly(client, () => remote.publish()),
    getPushKey: () => push.publicKey(),
    setPushSubscription: async (subscription) => {
      if (client.deviceId === null) throw new Error('Only a paired device can receive notifications.')
      if (!isPushSubscription(subscription)) throw new Error('Not a push subscription.')
      await remote.setPushSubscription(client.deviceId, subscription)
    },
  }
}

/** Main will send requests to this address, so it must at least be a secure web address. */
function isPushSubscription({ endpoint, keys }: PushSubscription): boolean {
  return URL.canParse(endpoint) && new URL(endpoint).protocol === 'https:' && typeof keys?.p256dh === 'string' && typeof keys.auth === 'string'
}

function desktopOnly<T>(client: Client, action: () => T): T {
  if (!client.desktop) throw new Error('Only the desktop can manage remote access.')
  return action()
}

function logFailures(results: PromiseSettledResult<unknown>[]): void {
  for (const result of results) if (result.status === 'rejected') console.error(result.reason)
}

function handleApi(api: Api, work: Work): (method: string, args: unknown[]) => Promise<unknown> {
  const methods = new Set<string>(apiMethods)
  return (method, args) => {
    if (!methods.has(method)) return Promise.reject(new Error(`Unknown method: ${method}`))
    const handler = api[method as keyof Api] as (...args: unknown[]) => Promise<unknown>
    return work.run(() => handler(...args))
  }
}

// The window controls drawn over the header on Windows and Linux. Electron
// can't read CSS variables, so these are the header's --chrome and --foreground
// in hex; one pixel shorter than the header so its bottom border shows.
function titleBarOverlay(): Electron.TitleBarOverlay {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#0b0b0b', symbolColor: '#e8e8e8', height: 39 }
    : { color: '#f5f5f5', symbolColor: '#0a0a0a', height: 39 }
}

let allowClose = false

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    backgroundColor: '#1c1c1e',
    // Linux has no app bundle to take the icon from; macOS ignores this.
    icon,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: titleBarOverlay() }),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
    },
  })

  if (process.platform !== 'darwin') {
    // Hidden rather than removed, so its shortcuts (reload, dev tools, zoom) still work.
    window.setMenuBarVisibility(false)
    const updateOverlay = () => window.setTitleBarOverlay(titleBarOverlay())
    nativeTheme.on('updated', updateOverlay)
    window.once('closed', () => nativeTheme.off('updated', updateOverlay))
  }

  window.on('close', (event) => {
    if (!allowClose) { event.preventDefault(); app.quit() }
  })
  window.once('ready-to-show', () => window.show())
  // Links that open a new window (a process's port, say) go to the default browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }
  return window
}

app.on('window-all-closed', () => app.quit())

/**
 * Electron's default menu without its Close Window item, so ⌘W/Ctrl+W reaches
 * the renderer and closes a tab. There's one window, so closing it would quit.
 * Its Reload has no shortcut, so ⌘R/Ctrl+R reaches the editor's replace.
 */
function applicationMenu(): Menu {
  const isMac = process.platform === 'darwin'
  return Menu.buildFromTemplate([
    isMac ? { role: 'appMenu' } : { label: 'File', submenu: [{ role: 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'Reload',
          // With no window focused (minimised, or DevTools in a window of its own), the app's window.
          click: (_item, window) => (window instanceof BrowserWindow ? window : BrowserWindow.getAllWindows()[0])?.webContents.reload(),
        },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { label: 'Window', submenu: isMac ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] : [{ role: 'minimize' }] },
  ])
}

// Read before loading the shell environment removes it. Only in `pnpm dev`, so a
// built app launched from a shell that inherited the variable doesn't load, and
// hand its API token to, another origin.
const devServerUrl = !app.isPackaged && process.env.NODE_ENV_ELECTRON_VITE === 'development' ? process.env.ELECTRON_RENDERER_URL : undefined
// Started before `ready` so the shell runs while Electron starts up. Agents and
// their settings lookups read the environment, so the API waits for it.
const shellEnv = loadShellEnv()

// Not top-level await: Electron doesn't emit `ready` until an ES module main
// script has finished evaluating, so awaiting it here would deadlock.
void app.whenReady().then(async () => {
  // Release versions are dates, so several builds can share one.
  app.setAboutPanelOptions({ applicationVersion: app.getVersion(), version: `built ${__BUILD_TIME__}` })
  Menu.setApplicationMenu(applicationMenu())
  const dataDir = app.getPath('userData')
  const projects = await ProjectStore.load(dataDir)
  const sessionStore = new SessionStore(dataDir)
  const settingDefaults = await SettingDefaults.load(join(dataDir, 'setting-defaults.json'))
  await shellEnv
  // Its dependencies are only used once a client connects, after they exist.
  const clients = new Clients({
    lastActiveProject: () => projects.getState().activeProjectId,
    isProjectOpen: (projectId) => projects.getState().projects.some((p) => p.id === projectId && p.isOpen),
    sessions: {
      openSession: (projectId, session) => sessions.openSession(projectId, session),
      setVisible: (session, visible) => sessions.setVisible(session, visible),
      setQueuedMessageHeld: (session, id, held) => sessions.setQueuedMessageHeld(session, id, held),
      closeSession: (session) => sessions.closeSession(session),
    },
    watch: (projectIds) => {
      files.watch(projectIds)
      gitWatcher.watch(projectIds)
      fileLists.watch(projectIds)
    },
  })
  const send = clients.send
  const remote = await RemoteAccess.load({
    dataDir,
    rendererDir: join(import.meta.dirname, '../renderer'),
    connect: (send, client) => serve(clients.connect(send, client)),
    onChange: (state) => send('remoteAccessChanged', state),
    tailscale: new TailscaleCli(),
  })
  const push = new PushSender(dataDir)
  const projectName = (projectId: string) => projects.getState().projects.find((p) => p.id === projectId)?.name ?? ''
  const pushAttention = new PushAttention({
    targets: () => remote.pushTargets(),
    desktopPresent: () => clients.desktopPresent,
    deviceShows: (deviceId, agentSessionId) => clients.deviceShows(deviceId, agentSessionId),
    projectName,
    send: async ({ deviceId, subscription }, payload) => {
      if ((await push.send(subscription, payload)) === 'gone') await remote.forgetPushSubscription(deviceId, subscription.endpoint)
    },
  })
  const attention = new DesktopAttention({
    projectName,
    focusSession: (session) => send('focusSession', session),
  })
  const supervisor = new Supervisor({
    projectPath: (projectId) => projects.getProject(projectId).path,
    send: (output) => send('screenOutput', output),
    onChanged: (processes) => send('processesChanged', processes),
  })
  const ideServer = await IdeServer.start((mcp, projectId) => {
    projects.getProject(projectId)
    registerSupervisorTools(mcp, supervisor, projectId)
  })
  const sessions = new SessionManager({
    adapters: { claude: createClaudeAdapter(), codex: codexAdapter },
    store: sessionStore,
    defaults: settingDefaults,
    projectPath: (projectId) => projects.getProject(projectId).path,
    sessionTabs: (projectId) => projects.sessionTabs(projectId),
    ideConnection: (projectId) => ideServer.connection(projectId),
    send,
    onSummariesChanged: (summaries) => {
      attention.update(summaries)
      pushAttention.update(summaries)
    },
  })
  await Promise.all(projects.getState().projects.map(async (p) => {
    await sessions.restoreTabs(p.id, await projects.sessionTabs(p.id)).catch(console.error)
  }))
  const fileLists = new FileLists(async (projectId) =>
    (await gitFiles(projects.getProject(projectId).path)) ?? files.listAllFiles(projectId))
  const projectSearch = new ProjectSearchRunner()
  const files = new ProjectFiles({
    projectPath: (projectId) => projects.getProject(projectId).path,
    send: (payload) => send('filesChanged', payload),
    onAnyChange: (projectId) => {
      fileLists.changed(projectId)
      send('gitChanged', { projectId })
    },
    trash: (path) => shell.trashItem(path),
  })
  const gitWatcher = new GitWatcher({
    projectPath: (projectId) => projects.getProject(projectId).path,
    onChanged: (projectId) => {
      fileLists.changed(projectId)
      send('gitChanged', { projectId })
    },
  })
  const terminals = new Terminals({
    dataDir,
    projectPath: (projectId) => projects.getProject(projectId).path,
    send: (output) => send('screenOutput', output),
    binDir: await installCli(dataDir),
    onOpenFile: (projectId, terminalId, path) => clients.openFileFromScreen(terminalId, { projectId, path }),
    onRunCommand: (projectId, terminalId, cwd, command) => {
      supervisor.start(projectId, { command, cwd }).then(
        ({ process }) => clients.openProcessFromScreen(terminalId, process),
        console.error,
      )
    },
  })
  const connections = new ConnectionStore(dataDir)
  const databases = new Databases({
    projectPath: (projectId) => projects.getProject(projectId).path,
    connection: (projectId, connectionId) => connections.getConnection(projectId, connectionId),
  })
  watchPresence((present) => {
    clients.setDesktopPresent(present)
    if (!present) pushAttention.desktopLeft()
  })

  const apiWork = new Work()
  // Agents start processes through the IDE server, so they stop first, as when quitting.
  const lifecycle = new ProjectLifecycle(projects, [[sessions], [terminals, supervisor, databases, connections]])
  const services: Services = { clients, remote, push, projects, sessions, lifecycle, files, fileLists, projectSearch, terminals, supervisor, connections, databases }
  // The API work belongs to the app rather than the connection, so quitting waits for it all.
  function serve(client: Client): Connection {
    // A client that is reconnecting missed whatever changed while it was away.
    client.send('sessionsChanged', sessions.summaries())
    client.send('processesChanged', supervisor.list())
    return { handle: handleApi(createApi(client, services), apiWork), close: () => clients.disconnect(client) }
  }

  // The desktop window has a listener of its own, so turning remote access on
  // or off, or changing its port, never disconnects it.
  // Its token is never written down, so only the windows of this launch can know it.
  const desktopToken = randomBytes(32).toString('base64url')
  const desktopOrigin = devServerUrl ? new URL(devServerUrl).origin : 'file://'
  const server = await ApiServer.start({
    port: 0,
    admits: (request) => request.headers.origin === undefined || request.headers.origin === desktopOrigin,
    connect: ({ token, activeProjectId }, send) => tokensMatch(token, desktopToken) ? serve(clients.connect(send, { activeProjectId })) : undefined,
  })
  await remote.start()

  let shuttingDown = false
  app.on('before-quit', (event) => {
    if (allowClose) return
    event.preventDefault()
    if (shuttingDown) return
    shuttingDown = true
    void (async () => {
      try {
        await Promise.all(BrowserWindow.getAllWindows().map((window) =>
          window.webContents.executeJavaScript('window.flushEdits()')))
      } catch (error) {
        // Unsaved edits are still in the editor, so the user can copy them before quitting again.
        shuttingDown = false
        await Promise.allSettled(BrowserWindow.getAllWindows().map((window) =>
          window.webContents.executeJavaScript('document.body.inert = false')))
        dialog.showErrorBox("Couldn't save before quitting", String(error))
        return
      }
      // Closing the databases first stops any query, which the API call running it would otherwise wait for.
      const databasesClosed = await Promise.allSettled([databases.closeAll()])
      // In dependency order: the renderer starts work for everything, agents call
      // the IDE server, and the IDE server starts processes.
      await apiWork.close()
      const sessionsClosed = await Promise.allSettled([sessions.close()])
      await ideServer.close()
      // Clients first: each one disconnecting changes what's watched.
      const disconnected = await Promise.allSettled([server.close(), remote.close()])
      logFailures([...databasesClosed, ...disconnected, ...(await Promise.allSettled([files.unwatch(), gitWatcher.unwatch(), terminals.closeAll(), supervisor.closeAll()]))])
      projectSearch.close()
      if (sessionsClosed[0].status === 'rejected') {
        dialog.showErrorBox("Couldn't save sessions before quitting", String(sessionsClosed[0].reason))
      }
      allowClose = true
      app.quit()
    })()
  })
  ipcMain.handle('apiConnection', (): ApiConnection => ({ url: server.url, token: desktopToken }))
  ipcMain.handle('chooseFolder', async (event): Promise<string | null> => {
    // `createDirectory` gives macOS's picker its New Folder button, which is how a new project starts.
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
    const window = BrowserWindow.fromWebContents(event.sender)
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('openFolderInFinder', async (_event, projectId: string, path: string): Promise<void> => {
    if (process.platform !== 'darwin') return
    const error = await shell.openPath(await files.folderPath(projectId, path))
    if (error) throw new Error(error)
  })
  attention.attach(createWindow())
})
