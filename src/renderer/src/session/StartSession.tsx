import { LoaderCircleIcon, MessageSquarePlusIcon, SquareTerminalIcon } from 'lucide-react'
import { useState } from 'react'
import { type AgentKind, agentKinds, maxPastSessions, type PastSession, type SessionPointer } from '../../../shared/agent'
import { api, errorMessage } from '../api'
import { relativeTime } from '../lib/time'

export const agentNames: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex', deepseek: 'DeepSeek' }
export const startButton =
  'hover:bg-accent focus-visible:bg-selected flex h-9 items-center gap-3 rounded-sm px-2.5 text-left font-medium outline-none compact:h-11'

/** Codex starts its app-server and a thread before a session can open, which can take seconds or fail. */
export function useStartSession(projectId: string, onStarted: (pointer: SessionPointer) => void) {
  const [starting, setStarting] = useState<AgentKind | null>(null)
  const [startError, setStartError] = useState<string | null>(null)

  async function start(agent: AgentKind) {
    if (starting) return
    setStarting(agent)
    setStartError(null)
    try {
      onStarted(await api.createSession(projectId, agent))
    } catch (error) {
      setStartError(`Couldn't start the ${agentNames[agent]} session: ${errorMessage(error)}`)
    } finally {
      setStarting(null)
    }
  }

  return { starting, startError, start }
}

/** A button per agent, the first focused if `autoFocus`. */
export function NewSessionButtons({ starting, onStart, autoFocus = false }: {
  starting: AgentKind | null
  onStart: (agent: AgentKind) => void
  autoFocus?: boolean
}) {
  return agentKinds.map((agent, index) => (
    <NewSessionButton key={agent} agent={agent} starting={starting} onStart={onStart} autoFocus={autoFocus && index === 0} />
  ))
}

function NewSessionButton({ agent, starting, onStart, autoFocus }: {
  agent: AgentKind
  starting: AgentKind | null
  onStart: (agent: AgentKind) => void
  autoFocus: boolean
}) {
  return (
    <button type="button" autoFocus={autoFocus} disabled={starting !== null} onClick={() => onStart(agent)} className={startButton}>
      {starting === agent ? (
        <LoaderCircleIcon className="text-muted-foreground size-4 animate-spin" />
      ) : (
        <MessageSquarePlusIcon className="text-muted-foreground size-4" />
      )}
      <span>
        {starting === agent ? `Starting ${agentNames[agent]}…` : `New ${agentNames[agent]} session`}
      </span>
    </button>
  )
}

export function NewTerminalButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={startButton}>
      <SquareTerminalIcon className="text-muted-foreground size-4" />
      <span>New terminal</span>
    </button>
  )
}

/** The most recent past sessions, and the rest on asking. */
export function PastSessionList({ sessions, onOpen }: { sessions: PastSession[]; onOpen: (session: PastSession) => void }) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? sessions : sessions.slice(0, maxPastSessions)
  return (
    <>
      {shown.map((session) => <PastSessionRow key={session.agentSessionId} session={session} onOpen={() => onOpen(session)} />)}
      {shown.length < sessions.length && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-selected flex h-8 items-center rounded-sm px-2.5 text-left outline-none compact:h-11"
        >
          Show all {sessions.length} sessions
        </button>
      )}
    </>
  )
}

export function PastSessionRow({ session, onOpen }: { session: PastSession; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="hover:bg-accent focus-visible:bg-selected flex h-8 items-center gap-3 rounded-sm px-2.5 text-left outline-none compact:h-11"
    >
      <span className="min-w-0 flex-1 truncate">{session.title || 'Untitled session'}</span>
      <span className="text-muted-foreground shrink-0 text-xs">
        {agentNames[session.agent]} · {relativeTime(session.lastActiveAt)}
      </span>
    </button>
  )
}
