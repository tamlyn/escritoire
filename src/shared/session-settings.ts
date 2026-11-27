import type { ModelChoice, SessionSettings, SettingChoices } from './agent'

/** What a session's settings stand for among the agent's choices, and how to name them. */
export type ResolvedSettings = {
  /** The chosen model, or the agent's default when none is chosen. */
  model: ModelChoice | undefined
  modelLabel: string
  /** The efforts the model offers. */
  efforts: string[]
  /**
   * The session's effort, or the one it moves to when it has none or the model
   * doesn't offer it. `undefined` until the model is known among the choices.
   */
  effort: string | null | undefined
  modeLabel: string
}

export function resolveSettings(settings: SessionSettings, choices: SettingChoices | null): ResolvedSettings {
  const model = choices ? findModel(choices.models, settings.model) : undefined
  // A model the choices don't list takes the efforts of the agent's default.
  const effortModel = model ?? choices?.models.find((m) => m.id === 'default')
  const mode = choices?.permissionModes.find((m) => m.id === settings.permissionMode)
  return {
    model,
    modelLabel: (choices && model && modelLabel(choices.models, model)) ?? settings.model ?? 'Default model',
    efforts: effortModel?.efforts ?? [],
    effort: effortModel ? effortFor(effortModel, settings.effort) : undefined,
    // The user's settings choose the mode until a run reports it.
    modeLabel: mode?.label ?? (settings.permissionMode === 'custom' ? 'Custom permissions' : settings.permissionMode) ?? 'Default mode',
  }
}

/**
 * The effort to pin the session to, or `undefined` when it needs no change.
 * Always pinned, since what the agent's default stands for isn't always known.
 */
export function effortToPin(settings: SessionSettings, choices: SettingChoices): string | null | undefined {
  const { effort } = resolveSettings(settings, choices)
  return effort !== undefined && effort !== (settings.effort ?? null) ? effort : undefined
}

// Claude Code reports the model it resolved, such as `claude-opus-5-5`, where
// the choices are mostly aliases that resolve to it.
function findModel(models: ModelChoice[], model: string | null | undefined): ModelChoice | undefined {
  if (!model) return models.find((m) => m.id === 'default')
  return (
    models.find((m) => m.id === model) ??
    models.find((m) => m.id !== 'default' && m.resolvedId === model) ??
    models.find((m) => m.resolvedId === model)
  )
}

function effortFor(model: ModelChoice, effort: string | null | undefined): string | null {
  const { efforts, defaultEffort } = model
  if (effort && efforts.includes(effort)) return effort
  if (defaultEffort && efforts.includes(defaultEffort)) return defaultEffort
  return efforts[Math.floor((efforts.length - 1) / 2)] ?? null
}

// Until the agent reports the model it chose, the default is named by the model it stands for.
function modelLabel(models: ModelChoice[], model: ModelChoice): string {
  if (model.id !== 'default' || !model.resolvedId) return model.label
  return models.find((m) => m.id !== 'default' && m.resolvedId === model.resolvedId)?.label ?? model.label
}
