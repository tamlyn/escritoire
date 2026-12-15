import {
  getSessionInfo,
  getSessionMessages,
  getSubagentMessages,
  importSessionToStore,
  type SessionStore,
  type SessionStoreEntry,
} from '@anthropic-ai/claude-agent-sdk'
import { forkedCommandPrefix, type Message } from './claude-transcript'

type Entry = SessionStoreEntry & {
  parentUuid?: string | null
  promptId?: string
  subtype?: string
  content?: unknown
  message?: { content?: unknown }
}

/** A subagent's saved entries, for finding the one a forked skill ran in. */
export type Subagent = { agentId: string; entries: Entry[] }

/**
 * A session's saved history as the SDK reads it, plus local commands' output,
 * which Claude Code saves as system entries that the SDK leaves out. A skill
 * that runs as a fork is a local command whose output is its final reply; its
 * own messages are saved as a subagent, nested here under the command as they
 * are live.
 */
export async function loadClaudeHistory(agentSessionId: string, cwd: string): Promise<Message[]> {
  // A new session has no transcript until its first turn, and importing one that doesn't exist throws.
  if (!(await getSessionInfo(agentSessionId, { dir: cwd }))) return []
  // Read raw, so the local commands' entries can be found too.
  const main = memoryStore()
  await importSessionToStore(agentSessionId, main, { dir: cwd, includeSubagents: false })
  const messages = (await getSessionMessages(agentSessionId, { dir: cwd, sessionStore: main })) as unknown as Message[]
  const entries = main.files.get('') ?? []
  if (!entries.some(isLocalCommand)) return messages
  // Subagents can be many and large, so they're read only when a command may have forked.
  const all = memoryStore()
  await importSessionToStore(agentSessionId, all, { dir: cwd })
  const subagents = [...all.files].flatMap(([subpath, entries]) => {
    const agentId = /^subagents\/agent-(.+)$/.exec(subpath)?.[1]
    return agentId ? [{ agentId, entries }] : []
  })
  return withLocalCommands(messages, entries, subagents, async (agentId) =>
    (await getSubagentMessages(agentSessionId, agentId, { dir: cwd, sessionStore: all })) as unknown as Message[],
  )
}

/** Each transcript's entries by subpath, the main transcript's under ''. */
function memoryStore(): SessionStore & { files: Map<string, Entry[]> } {
  const files = new Map<string, Entry[]>()
  return {
    files,
    append: async (key, batch) => {
      const subpath = key.subpath ?? ''
      files.set(subpath, files.get(subpath) ?? [])
      files.get(subpath)!.push(...batch)
    },
    load: async (key) => files.get(key.subpath ?? '') ?? null,
  }
}

/** Each local command's output after its command, with a forked skill's messages before its reply. */
export async function withLocalCommands(
  messages: Message[],
  entries: Entry[],
  subagents: Subagent[],
  subagentMessages: (agentId: string) => Promise<Message[]>,
): Promise<Message[]> {
  const byUuid = new Map(entries.map((entry) => [entry.uuid, entry]))
  const outputs = Map.groupBy(entries.filter(isLocalCommand), (entry) => entry.parentUuid!)
  const result: Message[] = []
  for (const message of messages) {
    result.push(message)
    for (const output of outputs.get(message.uuid as string) ?? []) {
      const command = byUuid.get(output.parentUuid!)!
      const fork = forkOf(command, output, subagents)
      if (!fork) {
        // Shown as older Claude Code saved it, as a user message.
        result.push({ type: 'user', uuid: output.uuid, message: { role: 'user', content: output.content }, parent_tool_use_id: null })
        continue
      }
      const parent = `${forkedCommandPrefix}${commandName(command)}`
      for (const child of await subagentMessages(fork.agentId)) {
        result.push({ ...child, parent_tool_use_id: parent, agent_id: fork.agentId })
      }
      result.push({
        type: 'assistant',
        uuid: output.uuid,
        message: { id: output.uuid, model: '<synthetic>', content: [{ type: 'text', text: stdout(output) }] },
        parent_tool_use_id: null,
      })
    }
  }
  return result
}

function isLocalCommand(entry: Entry): boolean {
  return entry.type === 'system' && entry.subtype === 'local_command' && typeof entry.parentUuid === 'string'
}

/**
 * The subagent a forked skill ran in: the first started for the command's
 * prompt, since the main agent doesn't run during it and any agents the skill
 * starts come later. A skill forked into the background only reports its
 * launch, so isn't nested.
 */
function forkOf(command: Entry, output: Entry, subagents: Subagent[]): Subagent | undefined {
  if (!command.promptId || String(output.content).includes('<forked-skill-launch>')) return undefined
  return subagents
    .filter((subagent) => subagent.entries.find((entry) => entry.type === 'user')?.promptId === command.promptId)
    .sort((a, b) => startedAt(a) - startedAt(b))[0]
}

function startedAt(subagent: Subagent): number {
  return Date.parse(subagent.entries.find((entry) => entry.timestamp)?.timestamp ?? '')
}

function commandName(command: Entry): string {
  const content = command.message?.content
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content) ? content.map((block: { text?: string }) => block.text ?? '').join('\n') : ''
  return /<command-name>\/?([^<]*)</.exec(text)?.[1] ?? /^\/(\S+)/.exec(text)?.[1] ?? 'skill'
}

function stdout(output: Entry): string {
  return /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(String(output.content))?.[1]?.trim() ?? ''
}
