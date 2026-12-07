import { type ClaudeProvider, createClaudeAdapter } from './claude'

// As DeepSeek's guide to Claude Code sets them: https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code
// The `[1m]` suffix tells Claude Code the model has a million-token context.
const flash = 'deepseek-flash[1m]'
const pro = 'deepseek-v4-pro'

export const deepseekProvider: ClaudeProvider = {
  kind: 'deepseek',
  env() {
    // From the login shell's environment (shell-env.ts), so the IDE never stores the key.
    const key = process.env.DEEPSEEK_API_KEY
    if (!key) throw new Error('Set DEEPSEEK_API_KEY in your shell profile, then restart Escritoire.')
    return {
      ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
      ANTHROPIC_AUTH_TOKEN: key,
      ANTHROPIC_MODEL: flash,
      ANTHROPIC_DEFAULT_OPUS_MODEL: flash,
      ANTHROPIC_DEFAULT_SONNET_MODEL: flash,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-flash',
      CLAUDE_CODE_SUBAGENT_MODEL: 'deepseek-flash',
      CLAUDE_CODE_EFFORT_LEVEL: 'max',
      CLAUDE_CODE_AUTO_COMPACT_WINDOW: '786432',
    }
  },
  models: [
    { id: 'default', label: 'Default', resolvedId: flash, efforts: [] },
    { id: flash, label: 'DeepSeek Flash', resolvedId: flash, efforts: [] },
    { id: pro, label: 'DeepSeek V4 Pro', description: 'Ignores images', resolvedId: pro, efforts: [] },
  ],
}

export const createDeepseekAdapter = () => createClaudeAdapter(deepseekProvider)
