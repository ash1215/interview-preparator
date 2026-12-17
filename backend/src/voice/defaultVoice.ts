// Builds the real voice providers from config (DESIGN §9). STT is always wired (a missing server is a
// recoverable, reported error). VAD is wired only when its model file is present, because hands-free
// mode cannot work without it; the controller reports that and push-to-talk still works.
import type { Config } from '../../config/default'
import type { VoiceServices } from '../orchestrator/orchestrator'
import { KokoroWorkerTts } from './kokoroWorkerTts'
import { SileroVadProvider } from './sileroVad'
import { WhisperHttpStt } from './whisperHttpStt'
import type { VoiceProviders } from './types'

export function createDefaultVoiceServices(config: Config): VoiceServices {
  const providers: VoiceProviders = {
    stt: new WhisperHttpStt({ baseUrl: config.sttUrl }),
    // Kokoro runs on a worker thread: in-process synthesis froze mic/VAD processing for the whole sentence.
    tts: new KokoroWorkerTts(config.ttsModelDir),
    vad: SileroVadProvider.isInstalled(config.vadModelPath)
      ? new SileroVadProvider(config.vadModelPath)
      : null,
  }
  return {
    providers,
    ...(config.sttPrompt ? { sttPrompt: config.sttPrompt } : {}),
  }
}
