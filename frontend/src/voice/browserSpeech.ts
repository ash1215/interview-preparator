// Zero-install speech for when the local speech servers are not running (PLAN P10.7, P10.10).
// Recognition turns the candidate's words into a chat message in the browser; synthesis reads the
// interviewer's sentences aloud. Both are optional: where the browser lacks them, callers say so.

interface RecognitionResultLike {
  readonly isFinal: boolean
  readonly length: number
  [index: number]: { readonly transcript: string }
}

interface RecognitionEventLike {
  readonly resultIndex: number
  readonly results: ArrayLike<RecognitionResultLike>
}

interface RecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: RecognitionEventLike) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}

type RecognitionCtor = new () => RecognitionLike

function recognitionCtor(): RecognitionCtor | null {
  const w = globalThis as {
    SpeechRecognition?: RecognitionCtor
    webkitSpeechRecognition?: RecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function browserRecognitionSupported(): boolean {
  return recognitionCtor() !== null
}

export interface RecognitionHandlers {
  /** The words so far in this press, including the one being spoken. */
  onInterim(text: string): void
  /** The final words of the press, once recognition has ended. May be empty. */
  onFinal(text: string): void
  onError(message: string): void
}

export interface RecognitionHandle {
  stop(): void
}

/** Starts listening until `stop()`. Returns `null` when the browser has no recognition. */
export function startBrowserRecognition(handlers: RecognitionHandlers): RecognitionHandle | null {
  const Ctor = recognitionCtor()
  if (!Ctor) return null
  const recognition = new Ctor()
  recognition.lang = 'en-US'
  recognition.continuous = true
  recognition.interimResults = true

  let finalText = ''
  recognition.onresult = (event) => {
    let interim = ''
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i]
      const transcript = result?.[0]?.transcript ?? ''
      if (result?.isFinal) finalText += transcript
      else interim += transcript
    }
    handlers.onInterim(`${finalText}${interim}`.trim())
  }
  recognition.onerror = (event) => {
    // `no-speech` and `aborted` are normal outcomes of a press, not failures worth showing.
    if (event.error !== 'no-speech' && event.error !== 'aborted') handlers.onError(event.error)
  }
  recognition.onend = () => handlers.onFinal(finalText.trim())
  recognition.start()
  return { stop: () => recognition.stop() }
}

export interface BrowserSpeaker {
  speak(text: string, options: { rate: number; onEnd(): void }): void
  cancel(): void
}

/** The browser's voice, or `null` where speech synthesis is missing. */
export function createBrowserSpeaker(): BrowserSpeaker | null {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return null
  return {
    speak(text, { rate, onEnd }) {
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.rate = rate
      utterance.onend = onEnd
      utterance.onerror = onEnd
      synth.speak(utterance)
    },
    cancel() {
      synth.cancel()
    },
  }
}
