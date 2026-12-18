// The voice controls above the composer (PLAN P10.15, P10.16): turn voice on, push to talk or
// hands-free, stop the reply, the live transcript, the VAD state, settings, and a latency pill.
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { TurnDto, TurnMetrics } from '@ip/shared'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useVoiceStore, type VadState } from '../stores/voiceStore'
import type { VoiceController } from '../voice/voiceController'
import { browserRecognitionSupported } from '../voice/browserSpeech'
import { PTT_HOTKEY_ARIA, PTT_HOTKEY_LABEL, attachPttHotkey } from '../voice/pttHotkey'
import { listMicrophones } from '../voice/micCapture'

/** The silence profiles of DESIGN §9.2: how long a pause may last before the turn ends. */
const SILENCE_PROFILES = [
  { label: 'Quick (0.8 s)', ms: 800 },
  { label: 'Normal (1.35 s)', ms: 1350 },
  { label: 'Patient (2.2 s)', ms: 2200 },
] as const

/** Kokoro voices shipped with the model (the English ones). */
const VOICES = [
  'af_heart',
  'af_bella',
  'af_nicole',
  'af_sarah',
  'af_sky',
  'am_adam',
  'am_michael',
  'bf_emma',
  'bf_isabella',
  'bm_george',
  'bm_lewis',
] as const

const VAD_LABEL: Record<VadState, string> = {
  idle: 'Listening',
  speaking: 'Hearing you',
  thinking_hold: 'Waiting to see if you are finished',
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const millis = (ms: number | undefined): string | null =>
  ms === undefined ? null : `${Math.round(ms)} ms`

/** The most recent turn of `role` that has timing data. */
function latestMetrics(turns: readonly TurnDto[], role: TurnDto['role']): TurnMetrics | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]
    if (turn?.role === role && turn.metrics) return turn.metrics
  }
  return null
}

/** Timing of the last exchange: the end of speech to the first audio, and the server's own split. */
export function LatencyPill() {
  const replyAudio = useVoiceStore((s) => s.replyAudio)
  const candidate = useChatStreamStore((s) => latestMetrics(s.turns, 'candidate'))
  const interviewer = useChatStreamStore((s) => latestMetrics(s.turns, 'interviewer'))
  const parts = [
    replyAudio ? `reply audio ${seconds(replyAudio.ms)}` : null,
    candidate?.sttMs !== undefined ? `stt ${millis(candidate.sttMs)}` : null,
    interviewer?.ttftMs !== undefined ? `first token ${millis(interviewer.ttftMs)}` : null,
    interviewer?.ttsFirstAudioMs !== undefined
      ? `first sentence ${millis(interviewer.ttsFirstAudioMs)}`
      : null,
  ].filter((p): p is string => p !== null)
  if (parts.length === 0) return null
  return (
    <span className="voice__latency" data-testid="latency" title="Timing of the last exchange">
      {parts.join(' · ')}
    </span>
  )
}

function Settings({ voice, live }: { voice: VoiceController; live: boolean }) {
  const config = useVoiceStore((s) => s.config)
  const micStatus = useVoiceStore((s) => s.micStatus)
  const deviceId = useVoiceStore((s) => s.deviceId)
  const speechInput = useVoiceStore((s) => s.speechInput)
  const speechOutput = useVoiceStore((s) => s.speechOutput)
  const [mics, setMics] = useState<{ deviceId: string; label: string }[]>([])
  // Changing the microphone or the recogniser needs voice to be off, because they are set up on start.
  const locked = micStatus === 'on' || micStatus === 'starting'
  const browserSpeech = browserRecognitionSupported()

  return (
    <details
      className="voice__settings"
      onToggle={(e) => {
        if (e.currentTarget.open) void listMicrophones().then(setMics, () => setMics([]))
      }}
    >
      <summary>Voice settings</summary>
      <div className="voice__settings-grid">
        <label>
          Pause before the answer ends
          <select
            value={config.vadSilenceMs}
            disabled={!live}
            onChange={(e) => voice.configure({ vadSilenceMs: Number(e.target.value) })}
          >
            {SILENCE_PROFILES.map((p) => (
              <option key={p.ms} value={p.ms}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Interviewer voice
          <select
            value={config.voiceId}
            disabled={!live}
            onChange={(e) => voice.configure({ voiceId: e.target.value })}
          >
            {VOICES.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed {config.speed.toFixed(2)}×
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.05}
            value={config.speed}
            disabled={!live}
            onChange={(e) => voice.configure({ speed: Number(e.target.value) })}
          />
        </label>
        <label className="voice__check">
          <input
            type="checkbox"
            checked={config.ttsEnabled}
            disabled={!live}
            onChange={(e) => voice.configure({ ttsEnabled: e.target.checked })}
          />
          Speak replies
        </label>
        <label>
          Speech recognition
          <select
            value={speechInput}
            disabled={locked}
            onChange={(e) => {
              const path = e.target.value as 'server' | 'browser'
              useVoiceStore.getState().setSpeechInput(path)
              // Hands-free needs the local voice activity model, so the browser path is push to talk.
              if (path === 'browser' && config.mode === 'vad') voice.configure({ mode: 'ptt' })
            }}
          >
            <option value="server">Local (whisper.cpp)</option>
            <option value="browser" disabled={!browserSpeech}>
              Browser {browserSpeech ? '' : '(not supported here)'}
            </option>
          </select>
        </label>
        <label>
          Voice output
          <select
            value={speechOutput}
            onChange={(e) =>
              useVoiceStore.getState().setSpeechOutput(e.target.value as 'server' | 'browser')
            }
          >
            <option value="server">Local (Kokoro)</option>
            <option value="browser">Browser voice</option>
          </select>
        </label>
        <label>
          Microphone
          <select
            value={deviceId}
            disabled={locked}
            onChange={(e) => useVoiceStore.getState().setDeviceId(e.target.value)}
          >
            <option value="">Default</option>
            {mics.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>
                {m.label || 'Microphone'}
              </option>
            ))}
          </select>
        </label>
      </div>
      {locked && (
        <p className="muted voice__hint">Turn voice off to change the microphone or recognition.</p>
      )}
    </details>
  )
}

export function VoiceBar({ voice, live }: { voice: VoiceController; live: boolean }) {
  const micStatus = useVoiceStore((s) => s.micStatus)
  const micError = useVoiceStore((s) => s.micError)
  const micLabel = useVoiceStore((s) => s.micLabel)
  const config = useVoiceStore((s) => s.config)
  const vadState = useVoiceStore((s) => s.vadState)
  const interim = useVoiceStore((s) => s.interimTranscript)
  const ttsPlaying = useVoiceStore((s) => s.ttsPlaying)
  const pttHeld = useVoiceStore((s) => s.pttHeld)
  const speechInput = useVoiceStore((s) => s.speechInput)
  const notice = useVoiceStore((s) => s.notice)
  const draft = useChatStreamStore((s) => s.draft !== null)

  // A hold-to-talk key that works from the editor and the whiteboard. It is attached only while
  // push to talk can start, so a held key never opens the microphone in any other state.
  const pttAvailable = micStatus === 'on' && config.mode === 'ptt' && live && !draft
  useEffect(() => {
    if (!pttAvailable) return
    return attachPttHotkey(window, voice)
  }, [pttAvailable, voice])

  if (micStatus === 'off' || micStatus === 'error') {
    return (
      <section className="voice" aria-label="Voice">
        <div className="voice__row">
          <button
            type="button"
            className="button button--small"
            disabled={!live}
            onClick={() => void voice.enable()}
          >
            {micStatus === 'error' ? 'Try the microphone again' : 'Turn on voice'}
          </button>
          {micError && (
            <span className="voice__error" role="alert">
              {micError}
            </span>
          )}
          <Settings voice={voice} live={live} />
        </div>
      </section>
    )
  }

  if (micStatus === 'starting') {
    return (
      <section className="voice" aria-label="Voice">
        <p className="muted voice__row">Starting the microphone…</p>
      </section>
    )
  }

  const pttDown = (e: PointerEvent<HTMLButtonElement>) => {
    // Keeps the release on this button even if the pointer leaves it. Not every event has an active pointer.
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // No active pointer for this id (a synthetic event): the release still arrives on the button.
    }
    voice.pttDown()
  }
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault()
      voice.pttDown()
    }
  }
  const keyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      voice.pttUp()
    }
  }

  const handsFree = config.mode === 'vad'
  return (
    <section className="voice" aria-label="Voice">
      <div className="voice__row">
        <div className="voice__modes" role="group" aria-label="Voice mode">
          <button
            type="button"
            className="button button--small"
            aria-pressed={!handsFree}
            onClick={() => voice.configure({ mode: 'ptt' })}
          >
            Push to talk
          </button>
          <button
            type="button"
            className="button button--small"
            aria-pressed={handsFree}
            disabled={speechInput === 'browser' || !live}
            title={
              speechInput === 'browser' ? 'Hands-free needs the local speech server' : undefined
            }
            onClick={() => voice.configure({ mode: 'vad' })}
          >
            Hands-free
          </button>
        </div>

        {handsFree ? (
          <span className={`voice__vad voice__vad--${vadState}`} role="status">
            <span className="voice__dot" aria-hidden="true" />
            {VAD_LABEL[vadState]}
          </span>
        ) : (
          <button
            type="button"
            className={`button button--small voice__ptt${pttHeld ? ' voice__ptt--held' : ''}`}
            aria-pressed={pttHeld}
            aria-keyshortcuts={PTT_HOTKEY_ARIA}
            title={`Hold ${PTT_HOTKEY_LABEL} to talk from anywhere`}
            disabled={!live || draft}
            onPointerDown={pttDown}
            onPointerUp={() => voice.pttUp()}
            onPointerCancel={() => voice.pttUp()}
            onKeyDown={keyDown}
            onKeyUp={keyUp}
          >
            {pttHeld ? 'Listening… release to send' : 'Hold to talk'}
          </button>
        )}

        {ttsPlaying && (
          <button
            type="button"
            className="button button--small button--danger"
            onClick={() => voice.stopSpeaking()}
          >
            Stop speaking
          </button>
        )}
        <LatencyPill />
        <button type="button" className="button button--small" onClick={() => voice.disable()}>
          Voice off
        </button>
        {micLabel && <span className="muted voice__device">{micLabel}</span>}
      </div>

      {interim && (
        <p className="voice__interim" aria-live="polite">
          {interim}
        </p>
      )}
      {notice && (
        <p className="voice__notice" role="status">
          {notice}{' '}
          <button
            type="button"
            className="link-button"
            onClick={() => useVoiceStore.getState().setNotice(null)}
          >
            Dismiss
          </button>
        </p>
      )}
      <Settings voice={voice} live={live} />
    </section>
  )
}
