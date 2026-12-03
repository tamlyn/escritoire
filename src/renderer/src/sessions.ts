import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  type AgentKind,
  applyEvent,
  type SessionEvent,
  type SessionPointer,
  type SessionSummary,
  type SessionView,
  type SettingChoices,
} from '../../shared/agent'
import { api, subscribe } from './api'

let summaries: SessionSummary[] = []
const summaryListeners = new Set<() => void>()

function setSummaries(next: SessionSummary[]) {
  summaries = next
  for (const listener of summaryListeners) listener()
}

// Main sends the list as each connection opens, then whenever it changes.
subscribe('sessionsChanged', setSummaries)

/** Live state of every loaded session, across all projects. */
export function useSessionSummaries(): SessionSummary[] {
  return useSyncExternalStore(
    (listener) => {
      summaryListeners.add(listener)
      return () => summaryListeners.delete(listener)
    },
    () => summaries,
  )
}

export function useSessionSummary(agentSessionId: string): SessionSummary | undefined {
  return useSessionSummaries().find((s) => s.agentSessionId === agentSessionId)
}

/** Asks before closing a working session, since closing stops its agent mid-turn. */
export function confirmCloseSession(agentSessionId: string): boolean {
  const session = summaries.find((s) => s.agentSessionId === agentSessionId)
  return session?.status !== 'working' || confirm(`${session.title || 'This session'} is still working. Stop it and close it?`)
}

/**
 * Calls `onClosed` when another client closes the session. Not when it merely
 * stops being loaded, as when its project closes.
 */
export function useSessionClosed(agentSessionId: string, onClosed: () => void): void {
  const latest = useRef(onClosed)
  latest.current = onClosed
  useEffect(
    () => subscribe('sessionClosed', (closed) => {
      if (closed.agentSessionId === agentSessionId) latest.current()
    }),
    [agentSessionId],
  )
}

/** `movedTo` is the session the conversation continues in after the agent reset it. */
export type OpenSession = { view: SessionView; draft: string; movedTo?: string }

/**
 * Opens a session in main and keeps a local copy of its view, folding in the
 * events main forwards after the snapshot.
 */
export function useSession(projectId: string, pointer: SessionPointer): OpenSession | null {
  const [state, setState] = useState<OpenSession | null>(null)
  const { agent, agentSessionId } = pointer

  useEffect(() => {
    const session = { agent, agentSessionId }
    let seq: number | undefined
    // The pointer can change in place, as when the phone follows a reset, and the old snapshot arrive after the new one.
    let disposed = false
    // Events can arrive before the snapshot does; hold them until it has.
    const early: SessionEvent[] = []

    const unsubscribe = subscribe('sessionEvent', (message) => {
      if (message.agentSessionId !== agentSessionId) return
      if (seq === undefined) {
        early.push(message)
        return
      }
      if (message.seq <= seq) return
      seq = message.seq
      const { event } = message
      setState((current) => current && {
        ...current,
        view: applyEvent(current.view, event),
        ...(event.type === 'conversationReset' ? { movedTo: event.agentSessionId } : {}),
      })
    })

    void api.openSession(projectId, session).then((opened) => {
      if (disposed) return
      seq = opened.seq
      const later = early.filter((e) => e.seq > opened.seq)
      if (later.length > 0) seq = later[later.length - 1]!.seq
      const reset = later.findLast((e) => e.event.type === 'conversationReset')?.event
      const movedTo = reset?.type === 'conversationReset' ? reset.agentSessionId : opened.movedTo
      setState({
        view: later.reduce((view, e) => applyEvent(view, e.event), opened.view),
        draft: opened.draft,
        ...(movedTo ? { movedTo } : {}),
      })
    })

    return () => {
      disposed = true
      unsubscribe()
      void api.closeSessionView(session)
    }
  }, [projectId, agent, agentSessionId])

  return state
}

const settingChoices = new Map<string, Promise<SettingChoices>>()

/** The agent's models and modes, asked for once per agent. */
export function useSettingChoices(projectId: string, agent: AgentKind): SettingChoices | null {
  const [choices, setChoices] = useState<SettingChoices | null>(null)
  useEffect(() => {
    let current = settingChoices.get(agent)
    if (!current) {
      current = api.getSettingChoices(projectId, agent)
      settingChoices.set(agent, current)
      // Asked again next time rather than failing for the rest of the app's life.
      current.catch(() => settingChoices.delete(agent))
    }
    let cancelled = false
    current.then((loaded) => cancelled || setChoices(loaded)).catch((error: unknown) => console.error(error))
    return () => {
      cancelled = true
    }
  }, [projectId, agent])
  return choices
}
