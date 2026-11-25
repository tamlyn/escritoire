import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { SessionPointer } from '../../../shared/agent'
import { api, flushers } from '../api'
import { SessionDraft } from './session-draft'

// Keep drafts with local edits or in-flight work between views.
const drafts = new Map<string, SessionDraft>()

export function useSessionDraft(projectId: string, { agent, agentSessionId }: SessionPointer, initialText: string) {
  const draft = useMemo(() => {
    const key = JSON.stringify([projectId, agent, agentSessionId])
    const existing = drafts.get(key)
    if (existing) {
      existing.readSavedText(initialText)
      return existing
    }
    const pointer = { agent, agentSessionId }
    const created = new SessionDraft(initialText, {
      save: (text) => api.saveDraft(pointer, text),
      send: (input) => api.sendMessage(pointer, input),
    }, (needed) => {
      if (needed) drafts.set(key, created)
      else if (drafts.get(key) === created) drafts.delete(key)
    })
    return created
  }, [projectId, agent, agentSessionId, initialText])
  useEffect(() => {
    flushers.add(draft.flush)
    return () => {
      flushers.delete(draft.flush)
      void draft.flush().catch(console.error)
    }
  }, [draft])
  return [draft, useSyncExternalStore(draft.subscribe, draft.snapshot)] as const
}
