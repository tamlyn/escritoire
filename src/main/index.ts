import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron'
import icon from '../../build/icon.png?asset'
import type { ApiConnection } from '../shared/api-client'
import { codexAdapter } from './agents/codex'
import { createClaudeAdapter } from './agents/claude'
import { type ApiServices, createApi, handleApi } from './api'
import { ApiServer, type Connection, tokensMatch } from './api-server'
import { type Client, Clients } from './clients'
import { gitFiles, GitWatcher } from './git'
import { IdeServer } from './ide-server'
import { registerSupervisorTools } from './ide-tools'
import { DesktopAttention } from './desktop-attention'
import { ProjectFiles } from './project-files'
import { ProjectLifecycle } from './project-lifecycle'
import { ProjectSearchRunner } from './project-search-runner'
import { FileLists } from './file-lists'
import { ProjectStore } from './project-store'
import { SessionManager } from './session-manager'
import { SessionStore } from './session-store'
import { SettingDefaults } from './setting-defaults'
import { watchPresence } from './presence'
import { PushSender } from './push'
import { PushAttention } from './push-attention'
import { RemoteAccess } from './remote-access'
import { TailscaleCli } from './tailscale'
import { loadShellEnv } from './shell-env'
import { Screens } from './screens'
import { Supervisor } from './supervisor'
import { ConnectionStore } from './sql/connection-store'
import { Databases } from './sql/databases'
import { installCli } from './cli/install'
import { Terminals } from './terminals'
import { Work } from './work'

function logFailures(results: PromiseSettledResult<unknown>[]): void {
  for (const result of results) if (result.status === 'rejected') console.error(result.reason)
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
  const screens = new Screens()
  const supervisor = new Supervisor({
    projectPath: (projectId) => projects.getProject(projectId).path,
    screens,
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
    // An SQL file keeps its connection.
    onRenamed: async (projectId, from, to) => void (await connections.moveFiles(projectId, from, to)),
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
    screens,
    binDir: await installCli(dataDir),
    onOpenFile: (projectId, terminalId, path) => screens.userOf(terminalId)?.send('openFile', { projectId, path }),
    onRunCommand: (projectId, terminalId, cwd, command) => {
      supervisor.start(projectId, { command, cwd }).then(
        ({ process }) => screens.userOf(terminalId)?.send('openProcess', process),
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
  const services: ApiServices = { clients, remote, push, projects, sessions, lifecycle, files, fileLists, projectSearch, terminals, screens, supervisor, connections, databases }
  // The API work belongs to the app rather than the connection, so quitting waits for it all.
  function serve(client: Client): Connection {
    // A client that is reconnecting missed whatever changed while it was away.
    client.send('sessionsChanged', sessions.summaries())
    client.send('processesChanged', supervisor.list())
    return { handle: handleApi(createApi(client, services), apiWork), close: () => {
      clients.disconnect(client)
      screens.release(client)
    } }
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
