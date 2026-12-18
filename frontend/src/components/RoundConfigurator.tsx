// "Start an interview" form. The round options are generated from each blueprint's JSON Schema
// (see schemaForm.ts), so only the provider, model, problem text and voice are fixed fields.
import { useMemo, useState, type FormEvent } from 'react'
import type { RoundBlueprintDto, RoundType, RuntimeCapabilities } from '@ip/shared'
import { roundLabel } from '../lib/format'
import { presetsFor, type RoundPreset } from '../lib/presets'
import { ApiError } from '../services/api'
import { useCreateInterview } from '../services/queries'
import {
  describeFields,
  humanizeOption,
  toggleOption,
  type FieldOption,
  type FieldSpec,
} from './schemaForm'

/** The voice choice on the setup form. Text only creates the interview with voice off. */
type VoiceChoice = 'off' | 'ptt' | 'vad'

export interface ProviderOption {
  id: string
  label: string
  available: boolean
  hint: string | null
}

/** Used until the capability check answers, so the form is usable straight away. */
const FALLBACK_PROVIDERS: ProviderOption[] = [
  { id: 'claude-cli', label: 'Claude Code CLI', available: true, hint: null },
  { id: 'cursor-cli', label: 'Cursor Agent CLI', available: true, hint: null },
]

/** Names the CLI accepts for `--model`. Free text is allowed too: models change faster than this list. */
export const MODEL_SUGGESTIONS: Readonly<Record<string, readonly string[]>> = {
  'claude-cli': ['sonnet', 'opus', 'haiku'],
}

export function providerOptions(capabilities: RuntimeCapabilities | undefined): ProviderOption[] {
  if (!capabilities) return FALLBACK_PROVIDERS
  return capabilities.providers.map((p) => ({
    id: p.id,
    label: p.label,
    // Installed but signed out still cannot run a turn.
    available: p.available && p.authenticated !== false,
    hint: p.hint,
  }))
}

export function firstAvailableProvider(options: readonly ProviderOption[]): string {
  return (options.find((o) => o.available) ?? options[0])?.id ?? 'claude-cli'
}

function FieldInput(props: {
  field: FieldSpec
  value: unknown
  error?: string
  onChange: (value: unknown) => void
}) {
  const { field, value, error, onChange } = props
  const id = `cfg-${field.key}`
  const errorId = error ? `${id}-error` : undefined

  if (field.kind === 'boolean') {
    return (
      <div className="field">
        <label className="field__check">
          <input
            id={id}
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {field.label}
        </label>
        {error && (
          <p className="field__error" id={errorId}>
            {error}
          </p>
        )}
      </div>
    )
  }

  if (field.kind === 'multi') {
    const selected = Array.isArray(value) ? (value as FieldOption[]) : []
    return (
      <fieldset className="field field--group" aria-describedby={errorId}>
        <legend>{field.label}</legend>
        <div className="chips">
          {field.options.map((option) => (
            <label key={String(option)} className="chip">
              <input
                type="checkbox"
                checked={selected.includes(option)}
                onChange={() => onChange(toggleOption(selected, option, field.options))}
              />
              {humanizeOption(option)}
            </label>
          ))}
        </div>
        {error && (
          <p className="field__error" id={errorId}>
            {error}
          </p>
        )}
      </fieldset>
    )
  }

  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      <select
        id={id}
        value={String(value ?? '')}
        aria-describedby={errorId}
        onChange={(e) => {
          // Options may be numbers (duration); hand back the original value, not the text.
          const picked = field.options.find((o) => String(o) === e.target.value)
          onChange(picked ?? e.target.value)
        }}
      >
        {field.options.map((option) => (
          <option key={String(option)} value={String(option)}>
            {humanizeOption(option)}
          </option>
        ))}
      </select>
      {error && (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  )
}

export function RoundConfigurator(props: {
  blueprints: readonly RoundBlueprintDto[]
  capabilities: RuntimeCapabilities | undefined
  onCreated: (interviewId: string) => void
}) {
  const { blueprints, capabilities, onCreated } = props
  const providers = useMemo(() => providerOptions(capabilities), [capabilities])

  const [roundType, setRoundType] = useState<RoundType>(blueprints[0]?.roundType ?? 'dsa')
  const blueprint = blueprints.find((b) => b.roundType === roundType) ?? blueprints[0]
  const fields = useMemo(
    () => (blueprint ? describeFields(blueprint.configSchema) : []),
    [blueprint],
  )

  // Edited values only; everything else comes from the blueprint's defaults.
  const [edits, setEdits] = useState<Record<string, unknown>>({})
  const [providerChoice, setProviderChoice] = useState<string | null>(null)
  const [model, setModel] = useState('')
  // The preset the fields came from, or '' once the candidate has changed a field by hand.
  const [presetId, setPresetId] = useState('')
  const [problemText, setProblemText] = useState('')
  const [voiceMode, setVoiceMode] = useState<VoiceChoice>('off')
  const create = useCreateInterview()

  if (!blueprint) return <p>No round types are available.</p>

  const config: Record<string, unknown> = { ...blueprint.defaults, ...edits }
  const providerId = providerChoice ?? firstAvailableProvider(providers)
  const provider = providers.find((p) => p.id === providerId)
  const needsProblemText = config['problemSource'] === 'custom_paste'
  const missingProblem = needsProblemText && problemText.trim() === ''
  const noProvider = !providers.some((p) => p.available)
  const blocked = noProvider || !provider?.available || missingProblem
  const serverErrors = create.error instanceof ApiError ? create.error.fieldErrors() : {}

  const presets = useMemo(() => presetsFor(blueprints.map((b) => b.roundType)), [blueprints])
  const preset: RoundPreset | undefined = presets.find((p) => p.id === presetId)

  function selectRound(next: RoundType): void {
    setRoundType(next)
    setEdits({})
    setPresetId('')
    create.reset()
  }

  function applyPreset(id: string): void {
    setPresetId(id)
    const next = presets.find((p) => p.id === id)
    if (!next) {
      setEdits({})
      return
    }
    setRoundType(next.roundType)
    setEdits({ ...next.config })
    create.reset()
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (blocked) return
    create.mutate(
      {
        roundType,
        config,
        aiProviderId: providerId,
        aiModel: model.trim() === '' ? undefined : model.trim(),
        customPrompt: problemText.trim() === '' ? undefined : problemText.trim(),
        voice: voiceMode === 'off' ? { enabled: false } : { enabled: true, mode: voiceMode },
      },
      { onSuccess: (interview) => onCreated(interview.id) },
    )
  }

  return (
    <form className="card configurator" onSubmit={submit} aria-label="Start an interview">
      <h2>Start an interview</h2>

      <div className="tabs" role="tablist" aria-label="Round type">
        {blueprints.map((b) => (
          <button
            key={b.roundType}
            type="button"
            role="tab"
            aria-selected={b.roundType === roundType}
            className={`tab${b.roundType === roundType ? ' tab--active' : ''}`}
            onClick={() => selectRound(b.roundType)}
          >
            {b.label || roundLabel(b.roundType)}
          </button>
        ))}
      </div>

      {presets.length > 0 && (
        <div className="field">
          <label htmlFor="preset">Preset</label>
          <select id="preset" value={presetId} onChange={(e) => applyPreset(e.target.value)}>
            <option value="">Custom</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {preset && <p className="field__hint">{preset.description}</p>}
        </div>
      )}

      <div className="fields">
        {fields.map((field) => (
          <FieldInput
            key={field.key}
            field={field}
            value={config[field.key]}
            error={serverErrors[`config.${field.key}`]}
            onChange={(value) => {
              setPresetId('')
              setEdits((prev) => ({ ...prev, [field.key]: value }))
            }}
          />
        ))}
      </div>

      <div className="field">
        <label htmlFor="problem-text">
          {needsProblemText ? 'Problem statement (required)' : 'Problem statement (optional)'}
        </label>
        <textarea
          id="problem-text"
          rows={4}
          value={problemText}
          maxLength={20_000}
          placeholder={
            needsProblemText
              ? 'Paste the problem you want to be asked.'
              : 'Leave empty and the interviewer chooses a problem.'
          }
          onChange={(e) => setProblemText(e.target.value)}
        />
      </div>

      <div className="fields">
        <div className="field">
          <label htmlFor="provider">AI interviewer</label>
          <select
            id="provider"
            value={providerId}
            onChange={(e) => setProviderChoice(e.target.value)}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.available}>
                {p.label}
                {p.available ? '' : ' (unavailable)'}
              </option>
            ))}
          </select>
          {provider && !provider.available && provider.hint && (
            <p className="field__hint">{provider.hint}</p>
          )}
        </div>

        <div className="field">
          <label htmlFor="model">Model (optional)</label>
          <input
            id="model"
            type="text"
            list="model-suggestions"
            value={model}
            maxLength={100}
            placeholder="CLI default"
            onChange={(e) => setModel(e.target.value)}
          />
          <datalist id="model-suggestions">
            {(MODEL_SUGGESTIONS[providerId] ?? []).map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>

        <div className="field">
          <label htmlFor="voice">Voice</label>
          <select
            id="voice"
            value={voiceMode}
            onChange={(e) => setVoiceMode(e.target.value as VoiceChoice)}
          >
            <option value="off">Text only</option>
            <option value="ptt">Push to talk</option>
            <option value="vad">Hands-free</option>
          </select>
        </div>
      </div>

      {noProvider && (
        <p className="field__error" role="alert">
          No AI interviewer is available. Install and sign in to one of the CLIs above.
        </p>
      )}
      {create.error && (
        <p className="field__error" role="alert">
          {create.error.message}
        </p>
      )}

      <button
        type="submit"
        className="button button--primary"
        disabled={blocked || create.isPending}
      >
        {create.isPending ? 'Starting…' : 'Start interview'}
      </button>
    </form>
  )
}
