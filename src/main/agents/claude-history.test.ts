import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { loadClaudeHistory, withLocalCommands } from './claude-history'

const user = (uuid: string, content: string, promptId: string) => ({
  type: 'user',
  uuid,
  promptId,
  timestamp: '2026-12-11T12:00:00.000Z',
  message: { role: 'user', content },
})
const output = (uuid: string, parentUuid: string, content: string) => ({ type: 'system', subtype: 'local_command', uuid, parentUuid, content })
const subagent = (agentId: string, promptId: string, timestamp: string) => ({
  agentId,
  entries: [{ type: 'user', uuid: `${agentId}-u`, promptId, timestamp }],
})
const saved = (entry: { type: string; uuid: string; message: unknown }) => ({ type: entry.type, uuid: entry.uuid, message: entry.message, parent_tool_use_id: null })

describe('withLocalCommands', () => {
  it("puts a forked skill's messages and reply after its command, and other commands' output as saved before", async () => {
    const fork = user('u1', '/code-review high', 'p1')
    const model = user('u2', '<command-name>/model</command-name>', 'p2')
    const entries = [
      fork,
      output('o1', 'u1', '<local-command-stdout>No issues found.</local-command-stdout>'),
      model,
      output('o2', 'u2', '<local-command-stdout>Set model to Sonnet</local-command-stdout>'),
    ]
    const subagents = [
      subagent('nested', 'p1', '2026-12-11T12:00:05.000Z'),
      subagent('a1', 'p1', '2026-12-11T12:00:01.000Z'),
      subagent('other', 'p0', '2026-12-11T11:00:00.000Z'),
    ]
    const asked: string[] = []
    const messages = await withLocalCommands([saved(fork), saved(model)], entries, subagents, async (agentId) => {
      asked.push(agentId)
      return [{ type: 'assistant', uuid: 'c1', message: { id: 'msg_1', content: [] }, parent_tool_use_id: null }]
    })

    expect(asked).toEqual(['a1'])
    expect(messages).toEqual([
      saved(fork),
      { type: 'assistant', uuid: 'c1', message: { id: 'msg_1', content: [] }, parent_tool_use_id: 'forked-command-code-review', agent_id: 'a1' },
      {
        type: 'assistant',
        uuid: 'o1',
        message: { id: 'o1', model: '<synthetic>', content: [{ type: 'text', text: 'No issues found.' }] },
        parent_tool_use_id: null,
      },
      saved(model),
      {
        type: 'user',
        uuid: 'o2',
        message: { role: 'user', content: '<local-command-stdout>Set model to Sonnet</local-command-stdout>' },
        parent_tool_use_id: null,
      },
    ])
  })

  it("leaves a skill forked into the background to report its launch", async () => {
    const command = user('u1', '/code-review', 'p1')
    const launch = '<local-command-stdout>Running in the background</local-command-stdout>\n<forked-skill-launch>{}</forked-skill-launch>'
    const messages = await withLocalCommands(
      [saved(command)],
      [command, output('o1', 'u1', launch)],
      [subagent('a1', 'p1', '2026-12-11T12:00:01.000Z')],
      async () => { throw new Error('Not a foreground fork') },
    )
    expect(messages.map((message) => message.uuid)).toEqual(['u1', 'o1'])
    expect(messages[1]!.type).toBe('user')
  })
})

describe('loadClaudeHistory', () => {
  it('has no history for a session before its first turn', async () => {
    expect(await loadClaudeHistory(randomUUID(), tmpdir())).toEqual([])
  })
})
