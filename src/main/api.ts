import { homedir } from 'node:os'
import { type Api, type AppState, apiMethods } from '../shared/api'
import type { Client, Clients } from './clients'
import type { FileLists } from './file-lists'
import {
  gitBlame,
  gitCommit,
  gitDiff,
  gitHeadText,
  gitHistory,
  gitPull,
  gitPush,
  gitSummary,
  gitRevert,
  gitSwitch,
} from './git'
import { completeDirectory } from './paths'
import type { ProjectFiles } from './project-files'
import type { Lifecycle } from './lifecycle'
import type { ProjectSearchRunner } from './project-search-runner'
import type { ProjectStore } from './project-store'
import type { PushSender } from './push'
import type { RemoteAccess } from './remote-access'
import type { Screens } from './screens'
import type { SessionManager } from './session-manager'
import type { ConnectionStore } from './sql/connection-store'
import type { Databases } from './sql/databases'
import type { Supervisor } from './supervisor'
import type { Terminals } from './terminals'
import type { Work } from './work'

export type ApiServices = {
  clients: Clients
  remote: RemoteAccess
  push: PushSender
  projects: ProjectStore
  sessions: SessionManager
  lifecycle: Pick<Lifecycle, 'close' | 'remove'>
  files: ProjectFiles
  fileLists: FileLists
  projectSearch: ProjectSearchRunner
  terminals: Terminals
  screens: Screens
  supervisor: Supervisor
  connections: ConnectionStore
  databases: Databases
}

/** The API as one client sees it. */
export function createApi(client: Client, { clients, remote, push, projects, sessions, lifecycle, files, fileLists, projectSearch, terminals, screens, supervisor, connections, databases }: ApiServices): Api {
  const activate = async (change: () => Promise<AppState>) => clients.activate(client, await change())
  const listProjectFiles = (projectId: string) => fileLists.get(projectId)
  // Each keystroke searches again, so a client's earlier search is abandoned.
  let search: AbortController | null = null
  return {
    getState: async () => clients.state(client, projects.getState()),
    openProject: (path) => activate(() => projects.openProject(path)),
    createProject: (path) => activate(() => projects.createProject(path)),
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
    writeFile: (projectId, path, text, expected) =>
      files.writeFile(projectId, path, text, expected, (change) => clients.sendToOthers(client, 'filesChanged', change)),
    createFile: (projectId, path) => files.createFile(projectId, path),
    createDirectory: (projectId, path) => files.createDirectory(projectId, path),
    createScratchFile: (projectId, extension) => files.createScratchFile(projectId, extension),
    renameFile: (projectId, from, to) => files.rename(projectId, from, to),
    deleteFile: (projectId, path) => files.delete(projectId, path),
    listProjectFiles,
    forgetFileList: async (projectId) => fileLists.changed(projectId),
    projectFilePath: (projectId, path) => files.projectPathOf(projectId, path),
    searchProject: async (projectId, query) => {
      search?.abort()
      const controller = (search = new AbortController())
      return projectSearch.search(projects.getProject(projectId).path, await listProjectFiles(projectId), query, controller.signal)
    },
    attachTerminal: (projectId, terminalId, size) =>
      screens.attach(client, terminalId, size, (given) => terminals.open(projectId, terminalId, given)),
    closeTerminal: (projectId, terminalId) => terminals.closeTerminal(projectId, terminalId),
    listProcesses: async () => supervisor.list(),
    startProcess: async (projectId, spec) => (await supervisor.start(projectId, spec)).process,
    stopProcess: (projectId, processId) => supervisor.stop(projectId, processId),
    restartProcess: async (projectId, processId) => void (await supervisor.restart(projectId, processId)),
    removeProcess: async (projectId, processId) => supervisor.remove(projectId, processId),
    attachProcess: (projectId, processId, size) => screens.attach(client, processId, size, () => supervisor.screen(projectId, processId)),
    detachScreen: async (screenId) => screens.detach(client, screenId),
    writeScreen: async (screenId, data) => screens.write(client, screenId, data),
    resizeScreen: async (screenId, size) => screens.resize(client, screenId, size),
    getGitSummary: (projectId) => gitSummary(projects.getProject(projectId).path),
    getGitDiff: (projectId, request) =>
      gitDiff(projects.getProject(projectId).path, request, (path) => files.readFile(projectId, path)),
    getGitHistory: (projectId) => gitHistory(projects.getProject(projectId).path),
    getGitCommit: (projectId, hash) => gitCommit(projects.getProject(projectId).path, hash),
    getGitBlame: (projectId, path, text) => gitBlame(projects.getProject(projectId).path, path, text),
    getGitHeadText: (projectId, path) => gitHeadText(projects.getProject(projectId).path, path),
    switchGitBranch: (projectId, branch) => gitSwitch(projects.getProject(projectId).path, branch),
    revertGitChanges: (projectId, path) =>
      gitRevert(projects.getProject(projectId).path, path, () => files.delete(projectId, path)),
    pullGit: (projectId) => gitPull(projects.getProject(projectId).path),
    pushGit: (projectId) => gitPush(projects.getProject(projectId).path),
    listConnections: (projectId) => connections.get(projects.getProject(projectId).id),
    saveConnection: async (projectId, connection) => {
      const saved = await connections.save(projects.getProject(projectId).id, connection)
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
    setPushSubscription: (subscription) => remote.setPushSubscription(client.deviceId, subscription),
  }
}

function desktopOnly<T>(client: Client, action: () => T): T {
  if (!client.desktop) throw new Error('Only the desktop can manage remote access.')
  return action()
}

export function handleApi(api: Api, work: Work): (method: string, args: unknown[]) => Promise<unknown> {
  const methods = new Set<string>(apiMethods)
  return (method, args) => {
    if (!methods.has(method)) return Promise.reject(new Error(`Unknown method: ${method}`))
    const handler = api[method as keyof Api] as (...args: unknown[]) => Promise<unknown>
    return work.run(() => handler(...args))
  }
}
