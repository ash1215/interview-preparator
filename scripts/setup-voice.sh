#!/usr/bin/env bash
# Downloads the voice models for Phase 10 into the user's data folder. No sudo, no Docker.
#
#   scripts/setup-voice.sh            download whatever is missing (safe to re-run)
#   scripts/setup-voice.sh --check    only report what is present
#
# Layout (matches the backend defaults in backend/config/default.ts; IP_STT_MODEL_PATH is only read here):
#   $IP_TTS_MODEL_DIR/onnx-community/Kokoro-82M-v1.0-ONNX/...   Kokoro TTS (kokoro-js, in-process)
#   $IP_VAD_MODEL_PATH                                          Silero VAD (ONNX, 16 kHz)
#   $IP_STT_MODEL_PATH                                          whisper.cpp model for the STT server
#
# The STT server is a separate process: start it with
#   whisper-server -m "$IP_STT_MODEL_PATH" --port "${IP_STT_PORT:-5004}"
# (`brew install whisper-cpp` provides it; that install needs no admin rights.)
set -euo pipefail

DATA_DIR="${IP_DATA_DIR:-$HOME/.interview-preparator}"
DATA_DIR="${DATA_DIR/#\~/$HOME}"
TTS_MODEL_DIR="${IP_TTS_MODEL_DIR:-$DATA_DIR/models}"
TTS_MODEL_DIR="${TTS_MODEL_DIR/#\~/$HOME}"
VAD_MODEL_PATH="${IP_VAD_MODEL_PATH:-$DATA_DIR/models/silero_vad.onnx}"
VAD_MODEL_PATH="${VAD_MODEL_PATH/#\~/$HOME}"
STT_MODEL_PATH="${IP_STT_MODEL_PATH:-$DATA_DIR/models/whisper/ggml-base.en.bin}"
STT_MODEL_PATH="${STT_MODEL_PATH/#\~/$HOME}"

KOKORO_REPO="https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main"
KOKORO_ROOT="$TTS_MODEL_DIR/onnx-community/Kokoro-82M-v1.0-ONNX"
KOKORO_FILES=(config.json tokenizer.json tokenizer_config.json onnx/model_quantized.onnx)

SILERO_URL="https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx"
WHISPER_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin"

CHECK_ONLY=0
if [[ "${1:-}" == "--check" ]]; then CHECK_ONLY=1; fi

say() { printf '%s\n' "$*"; }

# Downloads $1 to $2 unless $2 already exists. Writes to a temp name first so a failed download never
# leaves a half-written model that looks complete.
fetch() {
  local url="$1" dest="$2"
  if [[ -s "$dest" ]]; then
    say "  present  $dest"
    return 0
  fi
  if [[ "$CHECK_ONLY" == 1 ]]; then
    say "  missing  $dest"
    return 1
  fi
  mkdir -p "$(dirname "$dest")"
  local tmp="$dest.part"
  say "  fetching $url"
  if ! curl --fail --silent --show-error --location --retry 3 --retry-delay 2 --continue-at - --output "$tmp" "$url"; then
    rm -f "$tmp"
    say "  failed   $url (check the network; the model is not partially installed)" >&2
    return 1
  fi
  mv "$tmp" "$dest"
  say "  saved    $dest"
}

status=0

say "Kokoro TTS ($KOKORO_ROOT)"
for file in "${KOKORO_FILES[@]}"; do
  fetch "$KOKORO_REPO/$file" "$KOKORO_ROOT/$file" || status=1
done

say "Silero VAD ($VAD_MODEL_PATH)"
fetch "$SILERO_URL" "$VAD_MODEL_PATH" || status=1

say "whisper.cpp model for the STT server ($STT_MODEL_PATH)"
fetch "$WHISPER_URL" "$STT_MODEL_PATH" || status=1

if [[ "$CHECK_ONLY" == 0 && "$status" == 0 ]]; then
  say ""
  say "Voice models are ready. Start the STT server in another terminal:"
  say "  whisper-server -m \"$STT_MODEL_PATH\" --port ${IP_STT_PORT:-5004}"
fi

exit "$status"
