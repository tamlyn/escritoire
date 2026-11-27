import { describe, expect, it } from 'vitest'
import type { SettingChoices } from './agent'
import { effortToPin, resolveSettings } from './session-settings'

const choices: SettingChoices = {
  models: [
    { id: 'default', label: 'Default', resolvedId: 'claude-opus-5-5', efforts: ['low', 'medium', 'high'] },
    { id: 'opus', label: 'Opus', resolvedId: 'claude-opus-5-5', efforts: ['low', 'medium', 'high'], defaultEffort: 'high' },
    { id: 'haiku', label: 'Haiku', resolvedId: 'claude-haiku-5-5', efforts: [] },
  ],
  permissionModes: [{ id: 'plan', label: 'Plan' }],
}

describe('resolveSettings', () => {
  it('names the default by the model it stands for, until the agent reports one', () => {
    expect(resolveSettings({}, choices)).toMatchObject({ model: { id: 'default' }, modelLabel: 'Opus', effort: 'medium' })
  })

  it('finds an alias from the resolved model the agent reports', () => {
    expect(resolveSettings({ model: 'claude-opus-5-5' }, choices)).toMatchObject({ model: { id: 'opus' }, effort: 'high' })
  })

  it('names a model and mode it has no choices for as they are', () => {
    expect(resolveSettings({ model: 'unlisted', permissionMode: 'custom' }, choices))
      .toMatchObject({ model: undefined, modelLabel: 'unlisted', modeLabel: 'Custom permissions', efforts: ['low', 'medium', 'high'] })
    expect(resolveSettings({}, null)).toMatchObject({ modelLabel: 'Default model', modeLabel: 'Default mode', effort: undefined })
  })
})

describe('effortToPin', () => {
  it('pins an unset effort or one the model lacks, and leaves a valid one', () => {
    expect(effortToPin({}, choices)).toBe('medium')
    expect(effortToPin({ model: 'opus', effort: 'max' }, choices)).toBe('high')
    expect(effortToPin({ model: 'opus', effort: 'low' }, choices)).toBeUndefined()
  })

  it('clears the effort for a model without efforts, and leaves it cleared', () => {
    expect(effortToPin({ model: 'haiku', effort: 'high' }, choices)).toBeNull()
    expect(effortToPin({ model: 'haiku', effort: null }, choices)).toBeUndefined()
    expect(effortToPin({ model: 'haiku' }, choices)).toBeUndefined()
  })
})
