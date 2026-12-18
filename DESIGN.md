# Technical Design Document: Interview Preparator

**Document Status:** v1.0  
**Date:** December 14, 2026  
**Companion Document:** [`PRD.md`](./PRD.md)  
**Scope:** End-to-end system architecture, low-level module interfaces, database schema, wire protocols, AI CLI/SDK adapters, multimodal context engine, code sandbox, voice DSP/VAD pipeline, frontend state isolation, failure recovery, and testing strategy.

---

## 1. Design Principles & Architectural Invariants

1. **Backend Owns All Canonical Session State:** Following `claude-workbench`, the frontend is a reactive projection over REST + WebSocket. Refreshing the browser tab or surviving a laptop sleep/wake cycle restores the active timer, chat history, editor files, and whiteboard canvas without losing interview continuity.
2. **Strict Separation of High-Frequency Streams on Frontend:** Keystrokes in Monaco, pointer drags in Excalidraw, incoming LLM token deltas, and `16kHz`/`24kHz` PCM audio chunks operate in isolated stores/threads (`AudioWorklet`) so none triggers cross-panel React re-renders.
3. **Zero-Trust Execution & Read-Only AI Subprocesses:**
   - Candidate code is untrusted input and executes exclusively inside resource-capped sandboxes (Piston `isolate` container; local subprocess fallback restricted to explicit local-dev opt-in).
   - AI CLI agents (`claude`, `cursor-agent`) run in **read-only modes** (`--permission-mode plan --tools "Read"` and `--mode ask`) scoped to `~/.interview-preparator/interviews/<id>/` so prompt injection inside candidate code/notes can never execute arbitrary host shell commands or mutate host files.
4. **Single Active Turn Mutex per Interview (Except Barge-In Cancel):** At most one AI turn executes per `interviewId` at any instant, preventing concurrent writes to the same CLI session transcript (`<uuid>.jsonl`). A new turn while `streaming_ai` either aborts the active turn first (on voice barge-in / explicit stop) or rejects with `TURN_IN_PROGRESS`.
5. **Registry-Driven Extensibility:** Four clean registries decouple core orchestration from implementations:
   - `RoundBlueprintRegistry` (`dsa`, `lld`, `hld` → future `hr`, `hiring_manager`, `debugging`)
   - `AiProviderRegistry` (`claude-cli`, `cursor-cli` → future `anthropic-api`, `openai-api`, `gemini-api`, `ollama-local`)
   - `CodeRunnerRegistry` (`piston-docker`, `local-dev`, `judge0`)
   - `VoiceProviderRegistry` (`SttProvider` & `TtsProvider`: local ONNX/sidecar, browser passthrough, future cloud APIs)

---

## 2. Repository & Runtime Directory Blueprint

### 2.1 Monorepo Structure (npm Workspaces)

```text
interview-preparator/
├── package.json                        # npm workspaces: ["shared", "backend", "frontend"]
├── tsconfig.base.json                  # Strict TS config + "@ip/shared" path alias
├── .env.example                        # Committed template: every port/host/path knob with 5000-series defaults
├── .env                                # Git-ignored, user-edited; single source of truth for all ports (see §2.3)
├── .gitignore                          # Ignores .env, node_modules, dist
├── docker-compose.yml                  # Self-hosted Piston sandbox (+ optional whisper.cpp / kokoro sidecar); host ports from .env
├── PRD.md
├── DESIGN.md
├── shared/                             # @ip/shared — Zero runtime deps (except zod for shared schemas)
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts
│       ├── rounds.ts                   # RoundType, DsaConfig, LldConfig, HldConfig Zod schemas
│       ├── workspace.ts                # WorkspaceState, WorkspacePatch, VirtualFile, ExecutionResult
│       ├── wsProtocol.ts               # WsClientEvent, WsServerEvent, BinaryAudioFrameHeader
│       ├── apiTypes.ts                 # REST DTOs, DataEnvelope<T>, ErrorEnvelope, ErrorCode
│       └── scorecard.ts                # InterviewScorecard, DimensionScore, TimelineAnnotation
├── backend/                            # @ip/backend — Node.js >= 22, Express, ws, better-sqlite3 ^13, drizzle-orm
│   ├── package.json
│   ├── tsconfig.json
│   ├── config/
│   │   └── default.ts                  # Typed, Zod-validated Config built from the root .env (ports, bind host, dataDir, binary paths, timeouts)
│   ├── migrations/                     # Numbered SQL migrations (0001_init.sql, ...), applied on boot by db/client.ts
│   ├── content/
│   │   ├── problems/                   # Seeded DSA bank (spec, prompt, guide, references)
│   │   ├── lld-problems/               # Seeded LLD bank: problem.json (facade tests + stress), prompt.md, guide.md, reference.*, unsafe.*
│   │   └── hld-problems/               # Seeded system-design bank: problem.json, prompt.md, guide.md (11 prompts)
│   └── src/
│       ├── server.ts                   # HTTP + WS bootstrap, graceful SIGINT/SIGTERM shutdown
│       ├── db/
│       │   ├── schema.ts               # Drizzle SQLite schema
│       │   ├── client.ts               # WAL-mode SQLite connection + SQL migration runner (checksummed)
│       │   ├── mappers.ts              # Row -> DTO; drops providerSessionId, debug prompt, interviewer guide
│       │   └── repositories/           # interviewRepo, turnRepo, snapshotRepo, problemRepo, settingsRepo
│       ├── rounds/
│       │   ├── types.ts                # RoundBlueprint<TConfig> contract
│       │   ├── registry.ts
│       │   ├── dsaBlueprint.ts
│       │   ├── lldBlueprint.ts
│       │   └── hldBlueprint.ts
│       ├── context/
│       │   ├── liveWorkspaceCache.ts   # In-memory Tier-1 state + Tier-2 FlushBarrier per active interview
│       │   ├── diffEngine.ts           # Line numbering, Myers unified diff, LLD multi-file token budgeter
│       │   ├── excalidrawParser.ts     # Deterministic Excalidraw elements[] -> Semantic Graph + Graph Diff
│       │   ├── whiteboardImages.ts     # PNG check, per-version picture files, attachment for the AI
│       │   ├── fileViews.ts            # Per-file view (full / signatures / diff_only / marker) and the character budget
│       │   └── promptAssembler.ts      # Builds XML-structured <turn_context> + multimodal attachments
│       ├── ai/
│       │   ├── types.ts                # InterviewerAiProvider, AiStreamEvent
│       │   ├── registry.ts
│       │   ├── resolveExecutable.ts    # Login-shell PATH resolver (adapted from claude-workbench)
│       │   ├── ndjsonStream.ts         # Bounded 16MiB UTF-8 safe NDJSON line reader/writer
│       │   ├── claudeCliProvider.ts    # Warm stream-json worker pool + --resume recovery + --json-schema eval
│       │   ├── cursorCliProvider.ts    # create-chat + --resume --mode ask --stream-partial-output deduplicator
│       │   └── sdkProviderBase.ts      # Base class + ConversationHydrator for future API-key providers
│       ├── execution/
│       │   ├── types.ts                # CodeRunner interface, limits, SandboxError
│       │   ├── registry.ts             # CodeRunnerRegistry (piston | local | fake)
│       │   ├── executionService.ts     # POST /interviews/:id/execute: modes, language, one run at a time
│       │   ├── harness/                # Per-language test wrappers (python, javascript, java, cpp, go) + starters
│       │   ├── lld/                    # LLD facade runners (java, python, typescript), starters, harness builder, verdict logic
│       │   ├── cases.ts, functionRun.ts# Spec cases -> harness -> verdict, shared with the problem-bank check
│       │   ├── verdicts.ts             # Harness events + sandbox outcome -> Accepted / WA / CE / RE / TLE
│       │   ├── pistonRunner.ts         # HTTP client to local Piston Docker isolate sandbox
│       │   └── localSubprocessRunner.ts# Opt-in local fallback w/ timeout & output cap (weaker isolation)
│       ├── voice/
│       │   ├── voiceTurnController.ts  # Per-connection VAD + echo-guard + thinking-pause state machine
│       │   ├── sileroVad.ts            # ONNX Runtime Node Silero VAD v5 wrapper
│       │   ├── sentenceChunker.ts      # Streaming LLM token -> speakable clause splitter
│       │   ├── speechSanitizer.ts      # Strips markdown/code fences, normalizes Big-O & symbols for TTS
│       │   ├── stt/                    # SttProvider interface + WhisperCppHttpStt + MoonshineOnnxStt
│       │   └── tts/                    # TtsProvider interface + KokoroOnnxTts + KokoroFastApiTts
│       ├── orchestrator/
│       │   ├── interviewCoordinator.ts # Turn mutex, phase timer, twist trigger, AI <-> Voice <-> DB coordinator
│       │   ├── interviewFinisher.ts    # End / abandon / evaluate state machine, run registry, retry
│       │   └── evaluator.ts            # Builds the evaluation prompt, validates and normalises the scorecard
│       ├── websocket/
│       │   └── wsHub.ts                # Multiplexed JSON + Binary PCM WebSocket router + 30s heartbeat
│       └── api/
│           ├── middleware/             # errorHandler, zodValidator, requestLogger
│           └── routes/                 # health, rounds, problems, interviews, execution, settings
└── frontend/                           # @ip/frontend — React 19, Vite, TypeScript
    ├── package.json
    ├── vite.config.ts                  # Reads root .env (envDir: '..'); strictPort on IP_FRONTEND_PORT; proxies /api and /ws to IP_BACKEND_PORT
    ├── public/
    │   └── worklets/
    │       └── mic-pcm-processor.js    # AudioWorklet: 48kHz Float32 -> 16kHz Int16 PCM chunks
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── services/
        │   ├── api.ts                  # Typed REST client
        │   ├── interviewSocket.ts      # Multiplexed ManagedSocket (JSON + Binary ArrayBuffer)
        │   └── audioEngine.ts          # Mic AudioWorklet manager + gapless PCM TTS scheduler + barge-in flush
        ├── stores/
        │   ├── workspaceStore.ts       # Editor buffers, active tab, Excalidraw scene ref, dirty flags
        │   ├── chatStreamStore.ts      # Turns + live streaming AI delta buffer
        │   └── voiceStore.ts           # Mic state, VAD status, live partial transcript, TTS playback state
        ├── hooks/
        │   ├── useInterviewSession.ts  # Connects socket, wires Tier-1 debounced sync & Tier-2 flush responder
        │   └── usePhaseTimer.ts
        └── components/
            ├── setup/                  # Schema-driven RoundConfigurator form
            ├── workspace/              # Resizable split layout + DSA / LLD / HLD panel compositions
            │   ├── code/               # MonacoIdePanel, FileTreeSidebar, ExecutionConsoleDrawer
            │   ├── design/             # As built: HldWorkspace, HldBoardPanel (board and note tabs); the board code is in whiteboard/
            │   └── chat/               # InterviewChatPanel, VoiceControlBar, PhaseBadge
            └── report/                 # ScorecardView, DimensionRadar, ReplayPanel, WorkspaceViewer, replay.ts
```

### 2.2 Host Runtime Directory (`~/.interview-preparator/`)

```text
~/.interview-preparator/
├── data.db                             # SQLite WAL database
├── data.db-wal
├── data.db-shm
└── interviews/
    └── <interviewId>/                  # Isolated scratch workspace per interview
        ├── .cursor/
        │   └── rules/
        │       └── interviewer.mdc     # Auto-applied system persona rule for cursor-agent
        ├── .context/
        │   ├── whiteboard-v<N>.png     # Excalidraw picture per scene version (PNG, written only when the scene changed)
        │   └── whiteboard-latest.png   # Copy of the newest picture, for Cursor to read from the file
        └── workspace/                  # Materialized candidate code files (read-only reference for AI CLI)
            ├── solution.py             # (DSA) or src/ParkingLot.java, src/Spot.java ... (LLD)
            └── design-notes.md         # (HLD)
```

The root is overridable via `IP_DATA_DIR` so two instances (e.g. a stable one and a dev checkout) never share a SQLite file. `claude-workbench` uses `~/.claude-workbench/`, so the default paths never overlap with it either.

### 2.3 Configuration, Ports & Environment (`.env`)

**Why:** `claude-workbench` (backend `3001`, Vite `5173`) may run on the same machine at the same time. Ports are therefore **never hard-coded** anywhere — not in TypeScript, `vite.config.ts`, `docker-compose.yml`, or docs-driven scripts. They live in one root `.env`, editable before starting the servers.

**Defaults live in the 5000 series, starting at `5001`, not `5000`:** on macOS (Monterey+) the *AirPlay Receiver* service binds `*:5000` by default, so `5000` fails with `EADDRINUSE` on many dev Macs.

#### `.env.example` (committed; `cp .env.example .env` on first setup)

```dotenv
# ── Network binding ───────────────────────────────────────────────────────────
# Loopback only. Do NOT change to 0.0.0.0 unless you add auth: the AI agents and
# code runner sit behind these ports.
IP_BIND_HOST=127.0.0.1

# ── Ports (all in the 5000 series; change freely if something else holds them) ─
IP_BACKEND_PORT=5001     # Express REST + multiplexed WebSocket (/api/v1, /ws)
IP_FRONTEND_PORT=5002    # Vite dev server (browser entry point)
IP_PISTON_PORT=5003      # Piston code-execution sandbox (docker host port -> container 2000)
IP_STT_PORT=5004         # Optional local STT sidecar (whisper.cpp server / Moonshine)
IP_TTS_PORT=5005         # Optional local TTS sidecar (Kokoro-FastAPI); unused with in-process kokoro-js

# ── Service URLs (derived from the ports above by default; override for remote) ─
# IP_PISTON_URL=http://127.0.0.1:5003
# IP_STT_URL=http://127.0.0.1:5004
# IP_TTS_URL=http://127.0.0.1:5005

# ── Runtime paths & binaries ──────────────────────────────────────────────────
# IP_DATA_DIR=~/.interview-preparator
# IP_CLAUDE_BIN=claude
# IP_CURSOR_AGENT_BIN=cursor-agent
LOG_LEVEL=info
```

All variables use the `IP_` prefix so they cannot collide with `claude-workbench`'s own variables or a generic `PORT` set in the user's shell.

#### Single Source of Truth: `backend/config/default.ts`

```ts
const EnvSchema = z.object({
  IP_BIND_HOST: z.string().default('127.0.0.1'),
  IP_BACKEND_PORT: z.coerce.number().int().min(1024).max(65535).default(5001),
  IP_FRONTEND_PORT: z.coerce.number().int().min(1024).max(65535).default(5002),
  IP_PISTON_PORT: z.coerce.number().int().min(1024).max(65535).default(5003),
  IP_STT_PORT: z.coerce.number().int().min(1024).max(65535).default(5004),
  IP_TTS_PORT: z.coerce.number().int().min(1024).max(65535).default(5005),
  IP_PISTON_URL: z.string().url().optional(),
  // ...
}).superRefine((env, ctx) => {
  // Fail fast on self-collision (two services configured on one port).
  const ports = { IP_BACKEND_PORT: env.IP_BACKEND_PORT, IP_FRONTEND_PORT: env.IP_FRONTEND_PORT, /* ... */ }
  const seen = new Map<number, string>()
  for (const [name, port] of Object.entries(ports)) {
    const prior = seen.get(port)
    if (prior) ctx.addIssue({ code: 'custom', message: `${name} and ${prior} both set to ${port}` })
    seen.set(port, name)
  }
})
```

- `.env` is loaded with `dotenv` from an **absolute path resolved relative to the repo root** (not `process.cwd()`), so `npm run dev -w backend` and `npm run dev` from the root behave identically. Real shell environment variables take precedence over `.env` (`dotenv` default), so a one-off `IP_BACKEND_PORT=5101 npm run dev` also works without editing the file.
- The typed `Config` exposes **derived** values so no other module ever re-computes them: `pistonUrl`, `sttUrl`, `ttsUrl`, `allowedOrigins`, `backendOrigin`, `frontendOrigin`.
- `GET /api/v1/health/capabilities` echoes the effective (non-secret) ports and URLs so the Settings UI can show "Backend `5001` · Frontend `5002` · Piston `5003`" for easy diagnosis.

#### How each consumer reads the ports

| Consumer | Mechanism |
|---|---|
| **Backend** (`server.ts`) | `server.listen(config.backendPort, config.bindHost)`; `EADDRINUSE` handler prints the offending env var name and exits. |
| **Frontend code** | **Never contains a port.** REST uses relative `/api/v1`; the WebSocket URL is `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` — same-origin through the Vite proxy (identical to `claude-workbench`'s approach). No `VITE_*` port variables are exposed to browser bundles. |
| **Vite** (`vite.config.ts`) | `loadEnv(mode, path.resolve(__dirname, '..'), 'IP_')` → `server.port = IP_FRONTEND_PORT`, `server.host = IP_BIND_HOST`, **`server.strictPort = true`** (Vite otherwise silently bumps to the next free port, which would break the origin allow-list), `server.proxy = { '/api': http://host:IP_BACKEND_PORT, '/ws': { target: ws://host:IP_BACKEND_PORT, ws: true } }`. |
| **`docker-compose.yml`** | Compose auto-reads the root `.env`: `ports: ["${IP_BIND_HOST:-127.0.0.1}:${IP_PISTON_PORT:-5003}:2000"]` — the *host* port is configurable while the container-internal port (`2000`) stays fixed. Optional sidecars follow the same pattern. |
| **`pistonRunner.ts` / STT / TTS clients** | Use `config.pistonUrl` / `config.sttUrl` / `config.ttsUrl` only. |
| **Desktop launcher** (`desktop/`) | Reads the default ports from `.env.example` and `.env`, lets the user change app/Piston/STT ports on a ports screen before the first start, then passes all five as `IP_*` shell variables (which beat `.env`) plus `IP_FRONTEND_DIST` so the backend serves the built UI on `IP_BACKEND_PORT`. Opens `http://<IP_BIND_HOST>:<backend port>`, which is already in `allowedOrigins`. |
| **Playwright E2E** | Starts its own stack on a separate port block via env (`IP_BACKEND_PORT=5101 IP_FRONTEND_PORT=5102 …`) so tests can run next to a developer's live instance. |

#### Running next to `claude-workbench`
No action needed by default: `claude-workbench` uses `3001`/`5173`, this project uses `5001`–`5005`. If another tool already holds a port, edit `.env` **before starting the servers** and restart; every consumer above picks the change up from that one file.

---

## 3. Database Schema & Persistence Design

SQLite is initialized in `backend/src/db/client.ts` with:
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

### 3.1 Relational Schema (SQL DDL)

```sql
CREATE TABLE interviews (
  id                    TEXT PRIMARY KEY,              -- UUID v4
  round_type            TEXT NOT NULL,                 -- 'dsa' | 'lld' | 'hld' | ...
  status                TEXT NOT NULL,                 -- 'initializing' | 'active' | 'paused' | 'evaluating' | 'completed' | 'abandoned'
  problem_id            TEXT REFERENCES problems(id),
  custom_prompt         TEXT,
  config_json           TEXT NOT NULL,                 -- Validated against RoundBlueprint Zod schema
  ai_provider_id        TEXT NOT NULL,                 -- 'claude-cli' | 'cursor-cli' | ...
  ai_model              TEXT,                          -- e.g. 'sonnet', 'opus', 'gpt-5'
  provider_session_id   TEXT NOT NULL,                 -- Pinned CLI UUID for --session-id / --resume
  voice_config_json     TEXT NOT NULL,
  current_phase         TEXT NOT NULL,
  twist_injected        INTEGER NOT NULL DEFAULT 0,    -- Boolean (0/1) for LLD/HLD mid-round twist
  elapsed_active_ms     INTEGER NOT NULL DEFAULT 0,    -- Accurately tracks pause/resume across disconnects
  last_resumed_at       INTEGER,                       -- Unix epoch ms when active
  created_at            INTEGER NOT NULL,
  completed_at          INTEGER
);

CREATE INDEX idx_interviews_created_at ON interviews(created_at DESC);
CREATE INDEX idx_interviews_status ON interviews(status);

CREATE TABLE workspace_snapshots (
  id                        TEXT PRIMARY KEY,          -- UUID v4
  interview_id              TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  revision                  INTEGER NOT NULL,          -- Monotonic per interview
  files_json                TEXT NOT NULL,             -- Record<relativePath, { language, content }>
  active_file_path          TEXT,
  cursor_line               INTEGER,
  uml_mermaid               TEXT,
  whiteboard_elements_json  TEXT,                      -- Compact non-deleted Excalidraw elements
  whiteboard_scene_version  INTEGER,
  whiteboard_topology_text  TEXT,                      -- Extracted semantic graph text
  whiteboard_image_relpath  TEXT,                      -- e.g. '.context/whiteboard-v12.png' (PNG, named by scene version)
  notes_json                TEXT,                      -- HLD/DSA structured markdown tabs
  latest_execution_id       TEXT REFERENCES execution_runs(id),
  created_at                INTEGER NOT NULL,
  UNIQUE(interview_id, revision)
);

CREATE TABLE turns (
  id                        TEXT PRIMARY KEY,          -- UUID v4
  interview_id              TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  turn_index                INTEGER NOT NULL,          -- 0 = AI greeting, 1 = Candidate, 2 = AI ...
  role                      TEXT NOT NULL,             -- 'interviewer' | 'candidate' | 'system'
  input_mode                TEXT NOT NULL,             -- 'text' | 'voice' | 'system'
  content_text              TEXT NOT NULL,
  assembled_prompt_debug    TEXT,                      -- Stored for observability/debugging context diffs
  snapshot_id               TEXT REFERENCES workspace_snapshots(id),
  interrupted               INTEGER NOT NULL DEFAULT 0,-- 1 if cut short by candidate barge-in
  metrics_json              TEXT,                      -- { sttMs, flushMs, ttftMs, ttsFirstAudioMs, totalMs, inTokens, outTokens }
  created_at                INTEGER NOT NULL,
  UNIQUE(interview_id, turn_index)
);

CREATE TABLE execution_runs (
  id                        TEXT PRIMARY KEY,
  interview_id              TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  run_kind                  TEXT NOT NULL,             -- 'custom_stdin' | 'sample_tests' | 'hidden_tests' | 'concurrency_stress'
  runner_id                 TEXT NOT NULL,             -- 'piston-docker' | 'local-dev'
  language                  TEXT NOT NULL,
  verdict                   TEXT NOT NULL,             -- 'ok' | 'Accepted' | 'Wrong Answer' | 'Compile Error' | 'Runtime Error' | 'TLE' | 'Race Detected'
  stdout                    TEXT NOT NULL,
  stderr                    TEXT NOT NULL,
  compile_output            TEXT,
  test_results_json         TEXT,                      -- Per-case pass/fail/expected/actual
  duration_ms               INTEGER NOT NULL,
  created_at                INTEGER NOT NULL
);

CREATE TABLE evaluations (
  interview_id              TEXT PRIMARY KEY REFERENCES interviews(id) ON DELETE CASCADE,
  hire_signal               TEXT NOT NULL,             -- 'strong_no_hire' | 'no_hire' | 'lean_no_hire' | 'lean_hire' | 'hire' | 'strong_hire'
  overall_score             INTEGER NOT NULL,          -- 0..100
  executive_summary         TEXT NOT NULL,
  dimensions_json           TEXT NOT NULL,             -- DimensionScore[]
  strengths_json            TEXT NOT NULL,             -- string[]
  improvements_json         TEXT NOT NULL,             -- ImprovementItem[] w/ snapshot/turn citations
  timeline_moments_json     TEXT NOT NULL,             -- { turnIndex, label, sentiment }[]
  reference_solution_md     TEXT NOT NULL,
  created_at                INTEGER NOT NULL
);

CREATE TABLE problems (
  id                        TEXT PRIMARY KEY,
  round_type                TEXT NOT NULL,
  slug                      TEXT NOT NULL UNIQUE,
  title                     TEXT NOT NULL,
  difficulty                TEXT NOT NULL,
  topics_json               TEXT NOT NULL,
  prompt_markdown           TEXT NOT NULL,
  starter_files_json        TEXT NOT NULL,             -- Per-language starter file trees (supports both full & skeleton modes)
  test_harness_json         TEXT,                      -- Sample cases, hidden cases, LLD concurrency stress harness
  interviewer_guide_md      TEXT NOT NULL              -- NEVER sent to frontend; injected ONLY into AI system prompt
);

CREATE TABLE app_settings (
  id                        INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json             TEXT NOT NULL,             -- Executable overrides, default provider/voice, encrypted API keys
  updated_at                INTEGER NOT NULL
);
```

---

## 4. Wire Protocol & Shared Contract Design (`@ip/shared`)

### 4.1 Multiplexed WebSocket Framing (`ws://<IP_BIND_HOST>:<IP_BACKEND_PORT>/ws?interviewId=<uuid>&lastTurnIndex=<n>`; browsers use same-origin `/ws`)

Using a single WebSocket per active interview avoids split-brain connection states between chat and voice while preserving raw binary audio efficiency (`ws` library distinguishes frames via the `isBinary` flag in `ws.on('message', (data, isBinary) => ...)`).

#### Binary Audio Frames (`isBinary === true`)

```text
Upstream Mic Frame (Client -> Server):
┌──────────────┬──────────────────────────────────────────────────────────┐
│ Byte 0: 0x01 │ Bytes 1..N: 16kHz, 16-bit Signed LE Mono PCM             │
│ (1 byte)     │ Default N = 2048 bytes (1024 samples = 64.0 ms)          │
└──────────────┴──────────────────────────────────────────────────────────┘

Downstream TTS Frame (Server -> Client):
┌──────────────┬────────────────────────┬───────────────────┬─────────────┐
│ Byte 0: 0x02 │ Bytes 1..4: uint32LE   │ Bytes 5..6:       │ Bytes 7..N: │
│ (1 byte)     │ utteranceSeq           │ uint16LE sampleHz │ Int16LE PCM │
│              │ (monotonic per AI turn)│ (e.g. 24000)      │             │
└──────────────┴────────────────────────┴───────────────────┴─────────────┘
```
*Why include `utteranceSeq` and `sampleHz` in every downstream TTS binary header?*
1. **Race-Free Barge-In:** When the user interrupts turn `utteranceSeq = 7`, the client immediately increments `minAcceptedUtteranceSeq = 8`. Any already-in-flight TCP binary frames for `seq = 7` arriving milliseconds later are discarded in `O(1)` at byte offset `1` without audible pops or state desync!
2. **Self-Describing Sample Rate:** Kokoro-82M outputs `24000 Hz` PCM, Piper outputs `22050 Hz`, and Cartesia/ElevenLabs output `24000 Hz` or `44100 Hz`. Embedding `uint16LE sampleHz` lets `PcmPlaybackScheduler` construct the exact `AudioBuffer` rate without extra handshake state.

#### JSON Control Frames (`isBinary === false`)

```ts
// Client -> Server
export type WsClientMessage =
  | { type: 'workspace.sync'; clientRevision: number; patch: WorkspacePatch }
  | { type: 'workspace.flush_ack'; turnId: string; clientRevision: number; patch?: WorkspacePatch; whiteboardPngBase64?: string }
  | { type: 'chat.send'; clientTurnId: string; text: string; patch?: WorkspacePatch; whiteboardPngBase64?: string }
  | { type: 'chat.stop' }   // stop the reply in flight; a partial reply is kept as interrupted
  | { type: 'chat.retry' }  // re-run the AI for the last candidate turn (or the opening) after an error
  | { type: 'voice.configure'; config: VoiceSessionConfig }
  | { type: 'voice.ptt_start' }
  | { type: 'voice.ptt_commit'; patch?: WorkspacePatch; whiteboardPngBase64?: string }
  | { type: 'voice.barge_in'; reason: 'user_speech' | 'manual_stop_button' }
  | { type: 'voice.playback_status'; playing: boolean; currentUtteranceSeq?: number }
  | { type: 'session.pause_resume'; action: 'pause' | 'resume' }

// Server -> Client
export type WsServerMessage =
  | { type: 'session.state'; interview: InterviewDto; missedTurns: TurnDto[]; activeStreamBuffer?: string; activeTurnId?: string; serverRevision: number; workspace: WorkspaceState }
  | { type: 'workspace.request_flush'; turnId: string; needWhiteboardPng: boolean; deadlineMs: number }
  | { type: 'voice.vad_status'; state: 'idle' | 'speaking' | 'thinking_hold'; speechProb?: number }
  | { type: 'voice.transcript'; interim: boolean; text: string; turnId?: string }
  | { type: 'turn.committed'; candidateTurn: TurnDto }
  | { type: 'ai.turn_start'; turnId: string; utteranceSeq: number; providerId: string }
  | { type: 'ai.text_delta'; turnId: string; delta: string }
  | { type: 'ai.tts_sentence'; turnId: string; utteranceSeq: number; spokenText: string }
  | { type: 'ai.turn_complete'; turn: TurnDto }
  | { type: 'ai.turn_interrupted'; turnId: string; partialText: string }
  | { type: 'phase.tick'; phase: string; elapsedMs: number; remainingMs: number; nudge?: string }
  | { type: 'interview.status'; status: InterviewStatus }   // after session.pause_resume
  | { type: 'error'; code: ErrorCode; message: string; recoverable: boolean }
```

---

## 5. Orchestrator & State Machine Design

### 5.1 Turn Coordinator State Machine (`InterviewCoordinator`)

Each active interview holds one in-memory `InterviewCoordinator` instance keyed by `interviewId`:

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> ReceivingSpeech : VAD speech_start / PTT start
    ReceivingSpeech --> ThinkingHold : Silence > 300ms (holding up to 1350ms / +650ms clause hold)
    ThinkingHold --> ReceivingSpeech : Speech resumes before hangover expires
    ThinkingHold --> CollectingContext : Hangover expired / PTT commit
    Idle --> CollectingContext : chat.send (Text Turn)

    CollectingContext --> StreamingAi : Parallel STT + Workspace FlushBarrier resolved
    StreamingAi --> Idle : ai.turn_complete & TTS queue drained
    StreamingAi --> AbortingTurn : voice.barge_in / manual stop
    AbortingTurn --> ReceivingSpeech : Barge-in via user speech (AbortController fired, TTS cleared)
    AbortingTurn --> Idle : Manual stop button
```

**As built for the text path (Phase 4):**
- The mutex is a state check made before the first `await`. A second `chat.send` while the state is not `Idle` gets `TURN_IN_PROGRESS` and is not saved.
- The interviewer speaks first. When a tab connects and the interview has no turns, the coordinator runs a turn with `<session_event type="session_start">` instead of a candidate utterance.
- The candidate turn is saved (with a workspace snapshot) **before** the AI is called. If the provider fails, no interviewer turn is saved and `chat.retry` re-runs the AI from that stored turn and snapshot, so the prompt is rebuilt identically.
- `chat.stop` aborts the provider and keeps the streamed text as an interviewer turn with `interrupted = 1`. A stop before any text saves nothing.
- A turn is not tied to a socket. When the tab disconnects the reply continues, and a new tab gets `activeStreamBuffer` and `activeTurnId` in `session.state`, then the remaining deltas.
- A repeated `clientTurnId` is acknowledged with `turn.committed` and not run again.
- The provider session is created on the first turn (`providerSessionId` is empty until then).

### 5.2 Declarative `RoundBlueprint` Interface (`backend/src/rounds/types.ts`)

```ts
export interface PhaseDefinition {
  id: string
  label: string
  /** Fraction of total duration [0..1] when this phase normally starts */
  startFraction: number
  endFraction: number
  interviewerDirective: string
}

export interface RoundBlueprint<TConfig> {
  readonly roundType: RoundType
  readonly displayName: string
  readonly configSchema: z.ZodType<TConfig>
  readonly defaultConfig: TConfig

  durationMinutes(config: TConfig): number
  buildInitialWorkspace(problem: ProblemRow | null, config: TConfig): WorkspaceState
  getPhases(config: TConfig): PhaseDefinition[]
  /** Attributes for `<round_constraints/>`, as [name, value] pairs */
  describeConstraints(config: TConfig): [string, string][]
  buildSystemPrompt(params: { config: TConfig; problem: ProblemRow | null; voiceActive: boolean }): string

  /** Optional mid-interview twist (LLD: extensibility requirement at 62% elapsed time) */
  getMidRoundTwistDirective?(config: TConfig, problem: ProblemRow | null): string | null
}

/** A blueprint with its config applied; this is what the coordinator uses (`rounds/registry.ts: bindRound`). */
export interface BoundRound {
  roundType: RoundType
  displayName: string
  durationMs: number
  phases: PhaseDefinition[]
  constraints: [string, string][]
  buildInitialWorkspace(problem: ProblemRow | null): WorkspaceState
  buildSystemPrompt(params: { problem: ProblemRow | null; voiceActive: boolean }): string
  twistDirective(problem: ProblemRow | null): string | null
}
```

> **As built:** `extractTurnContext` is replaced by one generic context engine (`context/workspaceDelta.ts` + `promptAssembler.ts`) that treats code files, notes and the UML diagram the same way for every round, plus `describeConstraints`. Whiteboard topology text and the PNG attachment were added in Phase 9 (§7.2, §7.3, §10.4). `getEvaluationRubric(config, problem)` is built in Phase 7 (`rounds/rubrics.ts`, plain data: scale, dimensions with guidance, reference solution). `BoundRound.evaluationRubric(problem)` applies the config, so the LLD rubric gains a concurrency dimension only when `concurrencyMode !== 'none'`.

#### Mid-Round Twist Injection Logic (LLD only; HLD has no twist flag)
When `config.extensibilityTwist === true` and `!interview.twistInjected`:
- Checked at the start of `CollectingContext` when `elapsedActiveMs / totalDurationMs >= 0.62` AND the candidate is not currently stuck on a `Compile Error` (`latestExecution?.verdict !== 'Compile Error'`).
- Injects a one-time `<interviewer_twist_directive>` into that turn's prompt envelope and sets `twist_injected = 1` in SQLite.

### 5.3 Ending an Interview & Evaluation (`InterviewFinisher`, `evaluator.ts`)

**Status machine:** `active | paused → evaluating → completed`; `active | paused → abandoned` when the candidate never sent a message (no AI call, no scorecard). The status changes synchronously, before the first `await`, so two end calls at once start one evaluation. Ending an `evaluating` interview with no run in progress starts the evaluation again: this is the retry path, and it also recovers an interview left `evaluating` by a server restart.

**Flow of `POST /interviews/:id/end`** (body `{ patch?: WorkspacePatch }`):
1. Stop the coordinator turn, the clock and the phase timer; apply the optional final patch (the client sends its editor text with End, so no `workspace.request_flush` round trip is needed).
2. Persist the final workspace as a snapshot (skipped when that revision is already stored).
3. Run `evaluateInterview`. On success: upsert the `evaluations` row, set `completed_at` and `completed`, broadcast `interview.status`, dispose the provider session. On failure: the interview stays `evaluating`, an `error` message with code `EVALUATION_FAILED` (recoverable) is broadcast, and the failure message is kept in memory so `GET /interviews/:id` reports `evaluationState: { kind: 'failed', message }`.
4. Responses: 202 while the evaluation runs, 200 when there is nothing to wait for (already completed, abandoned); 404 unknown; 400 bad patch; 409 when the status cannot be ended (`initializing`).

**Time up:** the coordinator tick calls `onTimeUp` when `remainingMs` reaches 0, which ends the interview with reason `time_up`. Ticks are 10 s apart, so the end can lag by up to 10 s.

**Evaluator:**
- Input sections (`<rubric>`, `<problem>`, `<transcript>`, `<code_changes>`, `<final_workspace>`, `<executions>`) are escaped with `escapeText`, and the prompt says they are data and not instructions. Caps: transcript 60k characters (per turn 3000 / 1200 / 500 for older turns), code changes 20k, final workspace 50k (16k per file). Hidden-test inputs and expected values are never included, only pass/fail counts.
- One call to `generateStructuredJson`. Only `AI_OUTPUT_INVALID` triggers the single repair retry (the previous parse issue goes into the repair prompt); other provider errors fail at once. Two bad outputs raise `EvaluationError`.
- `checkScorecard` normalises a parsed scorecard: dimension ids must equal the rubric ids and the labels come from the rubric; `overallScore` is clamped into the `hireSignal` band (strong_no_hire 0–19, no_hire 20–39, lean_no_hire 40–54, lean_hire 55–69, hire 70–84, strong_hire 85–100); each evidence quote is re-anchored (the claimed turn, then any candidate turn, then the final files with file path and line; an unfindable quote keeps its text and loses its anchor); timeline items with an unknown turn index are dropped.

**Replay (`GET /interviews/:id/replay`):** `{ snapshots: [{ id, revision, createdAt, state }] }`, redacted by `redactForClient`. The client picks, for a candidate turn, the snapshot saved when that turn was sent; for an interviewer turn, the latest earlier candidate snapshot; before any snapshot it shows "Nothing had been saved". The last snapshot is the final workspace.

**History (`GET /interviews`):** `InterviewSummaryDto` adds `problemTitle`, `hireSignal`, `overallScore`; filters `roundType`, `hireSignal`, `status`, `from`, `to`, `limit`, `offset`.

**Detail (`GET /interviews/:id`):** `InterviewDetailDto { interview, turns, evaluationState, evaluation, problemTitle }`, with `evaluationState` one of `none | running | failed{message} | ready`. The report page polls it every 2 s only while `running`.

---

## 6. Low-Level Design: Pluggable AI Provider Subsystem

```mermaid
classDiagram
    class InterviewerAiProvider {
        <<interface>>
        +id: AiProviderId
        +checkAvailability() Promise~ProviderHealth~
        +createProviderSession(workspaceDir: string, systemPrompt: string) Promise~string~
        +streamTurn(params: StreamTurnParams) AsyncIterable~AiStreamEvent~
        +generateStructuredJson~T~(params: StructuredEvalParams) Promise~T~
        +disposeSession(interviewId: string) Promise~void~
    }

    class ClaudeCliProvider {
        -workers: Map~string, WarmClaudeWorker~
        -spawnOrAttachWorker()
        -writeNdjsonTurn()
    }

    class CursorCliProvider {
        -writeWorkspaceRules()
        -runPrintStreamTurn()
        -shouldEmitAssistantDelta()
    }

    class BaseSdkAiProvider {
        <<abstract>>
        #hydrator: ConversationHydrator
        +streamTurn()
    }

    InterviewerAiProvider <|.. ClaudeCliProvider
    InterviewerAiProvider <|.. CursorCliProvider
    InterviewerAiProvider <|.. BaseSdkAiProvider
    BaseSdkAiProvider <|-- AnthropicApiProvider
    BaseSdkAiProvider <|-- OpenAiApiProvider
    BaseSdkAiProvider <|-- OllamaLocalProvider
```

### 6.1 Safe NDJSON Stream Parser (`backend/src/ai/ndjsonStream.ts`)

Both `claude` and `cursor-agent` emit NDJSON over `stdout`. Naive `chunk.toString().split('\n')` fails in two ways in production:
1. Multi-byte UTF-8 codepoints split across OS pipe `64 KiB` `Buffer` boundaries produce replacement characters (`\uFFFD`).
2. Large `result` frames can exceed small line buffers, while unbounded buffers risk OOM on runaway output.

**Design of `NdjsonLineReader`:**
- Uses Node's `StringDecoder('utf8')` to decode `Buffer` chunks safely across multi-byte boundaries.
- Accumulates until `\n`, enforcing `MAX_LINE_BYTES = 16 * 1024 * 1024` (16 MiB).
- Parses each non-empty trimmed line via `JSON.parse` inside a `try/catch`; non-JSON diagnostic lines (if any leak before CLI stream-json guard initializes) are logged at `debug` level without crashing the turn stream.

### 6.2 `ClaudeCliProvider` Detailed Design

1. **Process Lifecycle (`WarmClaudeWorker`):**
   - Binary resolved once via `resolveExecutable('claude')` (`os.userInfo().shell -ic 'command -v claude'`).
   - On first turn of an interview, spawns in `cwd = sessionWorkspaceDir`:
     ```ts
     const args = [
       '-p',
       '--input-format', 'stream-json',
       '--output-format', 'stream-json',
       '--include-partial-messages',
       '--verbose',
       hasExistingTranscript ? '--resume' : '--session-id', providerSessionId,
       '--permission-mode', 'plan',
       '--tools', 'Read',
       '--disable-slash-commands',
       '--strict-mcp-config', // no account MCP connectors: ~230k -> ~2.5k tokens per session (measured in P5.9)
       '--system-prompt', systemPrompt,
       ...(model ? ['--model', model] : []),
     ]
     ```
   - `hasExistingTranscript` reuses `claude-workbench`'s exact check: scans `~/.claude/projects/*/${providerSessionId}.jsonl` so a fresh UUID uses `--session-id` while a server-restarted interview uses `--resume` (preventing `claude`'s `"No conversation found"` immediate exit).
   - **Idle Reaper:** A background timer closes `worker.stdin` (causing clean exit `rc=0` in ~0.4s) after `15 minutes` of inactivity; if the candidate resumes later, the worker transparently respawns with `--resume <providerSessionId>`.
2. **Turn Write & Multimodal Image Framing:**
   - Writes one NDJSON line to `worker.stdin`:
     ```ts
     const contentBlocks: unknown[] = [{ type: 'text', text: params.assembledUserPrompt }]
     for (const att of params.attachments ?? []) {
       contentBlocks.push({
         type: 'image',
         source: { type: 'base64', media_type: att.mimeType, data: att.base64Data },
       })
     }
     worker.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: contentBlocks } }) + '\n')
     ```
3. **Stream Event State Machine:**
   - Listens to `NdjsonLineReader` for the active turn:
     - `msg.type === 'stream_event'` & `msg.event?.type === 'content_block_delta'`:
       - `delta.type === 'text_delta'` → yields `{ type: 'text_delta', delta: delta.text }`, appends to `accumulatedText`.
       - `delta.type === 'thinking_delta'` → yields `{ type: 'thinking_delta', delta: delta.thinking }`.
     - `msg.type === 'result'`:
       - If `msg.is_error`: yields `{ type: 'error', code: 'AI_PROVIDER_ERROR', message: msg.result || 'Claude CLI error', recoverable: true }`.
       - Else: yields `{ type: 'turn_complete', fullText: msg.result || accumulatedText, usage: ... }` and resolves the generator!
4. **Barge-In Cancellation:**
   - When `params.signal` aborts mid-turn, `WarmClaudeWorker` kills the child process (`SIGTERM`), removes itself from `this.workers`, and yields—the next turn seamlessly spawns a fresh warm worker with `--resume <providerSessionId>`! This avoids half-drained NDJSON frames from the cancelled turn leaking into the next turn's pipe.
5. **Structured Scorecard Evaluation** (implemented in P3.10):
   - Runs a one-shot headless call. The prompt goes over stdin:
     `claude -p --output-format json (--resume | --session-id) <providerSessionId> --permission-mode plan --disallowed-tools "Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task" --disable-slash-commands --strict-mcp-config --json-schema '<ScorecardJsonSchema>'`
   - `--resume` is used only when a transcript exists. A fresh UUID with `--resume` fails with "No conversation found" (checked live).
   - Deviation from the first draft: `--tools ""` (and `--tools Read`) made the call hang until the timeout (checked live). Writes and network are denied by name instead, and plan mode still applies.
   - **Working directory and timeout (checked live in Phase 7):** `claude --resume` finds a session by the directory it was started in, so the one-shot call runs with `cwd` = the interview workspace directory (`RunCommandOptions.cwd`); without it the call fails with "No conversation found". A scorecard takes 36–96 s, so the structured timeout is 300 s for both providers (it was 180 s). A failed call puts the first 300 characters of stderr/stdout into the error.
   - Parses `structured_output` and validates it through the caller's `parse` (for example `InterviewScorecardSchema.parse()`). A failure raises `AI_OUTPUT_INVALID`.

### 6.3 `CursorCliProvider` Detailed Design

1. **Session Initialization (`createProviderSession`):**
   - Executes `<cursorAgentBin> create-chat` via login shell and extracts UUID (`/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i`).
   - Writes `<sessionWorkspaceDir>/.cursor/rules/interviewer.mdc`:
     ```markdown
     ---
     description: Core AI Interviewer persona and strict non-spoiler rules
     alwaysApply: true
     ---
     <Rendered System Prompt for Round + Config + Problem Guide>
     ```
2. **Per-Turn Execution (`streamTurn`):**
   - Every attachment is written atomically (`writeFileAtomic`) under `<sessionWorkspaceDir>/.context/`. A whiteboard picture goes to `whiteboard-v<N>.png` and to `whiteboard-latest.png`, which `<whiteboard_visual>` names in the prompt. For Cursor the text tells the model to open that file (§7.3). A plain "attached to this message" pointer was ignored in a live check.
   - Spawns `<cursorAgentBin>` directly via `child_process.spawn` (no shell interpolation of candidate prompt!). Deviation (P3.7): the prompt is written to stdin, not passed in argv. `cursor-agent -p` reads stdin when there is no positional prompt, and a large workspace can exceed the macOS argument limit:
     ```ts
     const args = [
       '-p',
       '--resume', params.providerSessionId,
       '--workspace', params.sessionWorkspaceDir,
       '--trust',
       '--mode', 'ask',
       '--output-format', 'stream-json',
       '--stream-partial-output',
       ...(params.model ? ['--model', params.model] : []),
     ]
     ```
3. **Exact Partial-Output Deduplicator:**
   ```ts
   function extractCursorTextDelta(evt: Record<string, any>): string | null {
     if (evt.type !== 'assistant') return null
     // Verified Cursor CLI stream-json contract:
     // - timestamp_ms present & model_call_id absent => genuine live delta
     // - model_call_id present => pre-tool buffered flush (duplicate)
     // - timestamp_ms absent => end-of-turn buffered flush (duplicate)
     if (!('timestamp_ms' in evt) || 'model_call_id' in evt) return null
     const blocks = evt.message?.content
     if (!Array.isArray(blocks)) return null
     return blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('')
   }
   ```
4. **Barge-In Cancellation:**
   - `params.signal.addEventListener('abort', () => killProcessGroup(child))` (`SIGTERM` followed by `SIGKILL` fallback after `1500ms`). Implemented as `terminateProcessGroup` in `processGroup.ts` (P3.9). Each child starts detached, so its group id equals its pid and the group signal reaches helper processes.
   - The turn's process group is killed on abort. A `worker-server` daemon that a completed turn left in the workspace is stopped on dispose, not on abort. See §6.4.

### 6.4 Verified CLI Behaviour (Phase 3 captures)

Measured on this machine with claude 2.1.119 and cursor-agent 2026.12.15. Fixtures are in `backend/src/ai/__fixtures__/` (scrubbed).

- **Warm Claude worker works.** One process served two turns, and the second recalled the first ("PELICAN-42"). Closing stdin exits it with code 0.
- **Claude's `--resume` restores memory** after the process has exited. A fresh session ID with `--resume` fails with "No conversation found" and exit 1.
- **Claude emits thinking before text.** `thinking_delta` events come first, so only `text_delta` is reply text. The first-token delay can be about 9–11 s while the model thinks.
- **Claude abort.** Killing the group after the first text deltas leaves no `claude` process. A server hard-killed with SIGKILL during a session also leaves none, because the stdin pipe closes and the worker exits.
- **Claude tool attempts.** With `--tools Read`, a prompt that invites tools can start a tool call (`input_json_delta`). Turn prompts should say "do not use tools". Plan mode denies writes either way.
- **Cursor dedupe.** Live deltas have `timestamp_ms` and no `model_call_id`. A pre-tool flush has both fields and repeats text already streamed. The end-of-turn message has no timestamp. Only live deltas count (P3.8).
- **Cursor stdin.** `cursor-agent -p` with `--resume` reads its prompt from stdin.
- **Cursor memory.** `--resume <chatId>` keeps context across processes ("HERON-77" recalled after a restart).
- **Cursor `worker-server` daemon (decided: cleanup on dispose).** A completed `cursor-agent -p` turn in a workspace starts a `cursor-agent ... worker-server` process. It is re-parented to `launchd` and sits in its own process group, so a group kill of the turn does not reach it. It persisted across completed turns and idle periods (over 90 s), and later turns in the same directory reuse it. A turn aborted before it completed started no daemon in a fresh workspace.
  - Policy: `disposeSession(interviewId, workspaceDir)` (interview deleted or ended) stops the daemon whose cwd matches the session root exactly. `closeAll()` (server shutdown, wired in P4.5) does the same for every session root. Discovery uses `ps` for the process list and `lsof -d cwd` for each PID's cwd. Paths are compared after `realpath`. Other workspaces and the developer's own daemons are never touched.
  - Stop sequence: `SIGTERM`, poll, `SIGKILL` after the 1.5 s grace.
  - Verified live: a daemon was found at its workspace path and reused across two turns. After dispose, none was left for that workspace.

### 6.5 Future API-Key Providers (`BaseSdkAiProvider` & `ConversationHydrator`)

When API keys are added (`AnthropicApiProvider`, `OpenAiApiProvider`, `GeminiApiProvider`, `OllamaLocalProvider`):
- Unlike CLI providers (which maintain transcript state on disk under `providerSessionId`), stateless HTTP Chat Completion / Messages APIs require sending `messages[]` on each request.
- **`ConversationHydrator` Sliding-Window Strategy:**
  - Turns `0 .. N-3`: Includes candidate raw message + compact `<workspace_diff>` only + interviewer response (omitting stale base64 PNGs and redundant full-file dumps).
  - Turns `N-2 .. N` (most recent 2 turns): Includes full materialized active files + latest whiteboard PNG attachment.
  - Keeps prompt token growth **linear in conversation text, `O(1)` in codebase/image size**, maximizing prompt-cache hit rates on Anthropic/OpenAI!

---

## 7. Multimodal Context Engine & Excalidraw Semantic Parser

### 7.1 Two-Tier Workspace Synchronization & `FlushBarrier`

> **As built:** the snippet below is split into `LiveWorkspaceCache` (state, merge, snapshots) and `FlushBarrier` (`request` / `acknowledge` / `cancel`, 250 ms deadline on an injectable `Scheduler`). A late or foreign acknowledgement is ignored, and a patch that breaks a limit is reported as `patchError` without failing the turn.

```ts
export class LiveWorkspaceCache {
  private states = new Map<string, WorkspaceState>()
  private pendingFlushes = new Map<string, {
    resolve: (res: FlushPayload) => void
    timer: NodeJS.Timeout
  }>()

  applyPatch(interviewId: string, patch: WorkspacePatch): WorkspaceState { /* merges files/notes/elements & bumps revision */ }

  /** Called when server-side VAD confirms speech_end */
  requestImmediateFlush(
    interviewId: string,
    sendWs: (msg: WsServerMessage) => void,
    timeoutMs = 250,
  ): Promise<WorkspaceState> {
    const turnId = randomUUID()
    const current = this.states.get(interviewId)!
    const needPng = current.whiteboardSceneVersion !== current.lastPngSceneVersion

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingFlushes.delete(turnId)
        resolve(this.states.get(interviewId)!) // Graceful fallback to Tier-1 debounced state
      }, timeoutMs)

      this.pendingFlushes.set(turnId, {
        timer,
        resolve: (payload) => {
          clearTimeout(timer)
          if (payload.patch) this.applyPatch(interviewId, payload.patch)
          if (payload.whiteboardPngBase64) this.storeWhiteboardPng(interviewId, payload.whiteboardPngBase64)
          resolve(this.states.get(interviewId)!)
        },
      })

      sendWs({ type: 'workspace.request_flush', turnId, needWhiteboardPng: needPng, deadlineMs: timeoutMs })
    })
  }
}
```
*Latency Impact:* While `requestImmediateFlush` completes a `~5–30ms` localhost WebSocket RTT (plus `~40ms` offscreen canvas PNG export only when the whiteboard changed), the backend **simultaneously** runs STT inference (`~120–250ms`) via `Promise.all([sttPromise, flushPromise])`. Net added wall-clock latency: **`0 ms`**.

### 7.2 Excalidraw Semantic Graph Extraction Algorithm (`excalidrawParser.ts`)

> **As built (Phase 9):** the parser is `context/excalidrawParser.ts`. Where it differs from the steps below: (1) colour is not part of the topology text; (2) a dashed or dotted rectangle that holds a shape, or a solid one that holds two or more, is a *group* (a boundary), not a node, so a frame never becomes a component; (3) free text attaches to the smallest container around it, else to the nearest arrow midpoint (within 24 px, under 40 characters), else to an enclosing group label, else it becomes a free note; (4) caps: 200 nodes, 400 edges, 40 notes, 80 characters per label. `diffTopologies` lists at most 40 changes, then "… and N more changes". Tests: `test/context/excalidrawParser.test.ts`.

Candidates in HLD interviews frequently draw fast: sometimes they bind arrows cleanly to shapes; other times an arrow visually starts/ends `10px` outside a box without snapping `startBinding`, or they place a text label *inside* a rectangle without double-clicking to bind `containerId`. Our parser handles **both bound and unbound geometry**:

```ts
export interface SemanticTopology {
  nodes: { id: string; shortId: string; kind: string; label: string; parentFrame?: string }[]
  edges: { fromId: string; toId: string; label?: string; bidirectional: boolean }[]
  freeNotes: string[]
}
```

**Step-by-Step Extraction Algorithm:**
1. **Filter Active Elements:** Keep `el` where `!el.isDeleted`. Partition into `containers` (`rectangle`, `ellipse`, `diamond`, `image`), `frames` (`frame`), `connectors` (`arrow`, `line`), and `texts` (`text`).
2. **Resolve Node Labels (Bound + Geometric Containment Fallback):**
   - If `textEl.containerId` references a container `C`, attach `textEl.text` to `C`.
   - Else if `textEl`'s center `(x + w/2, y + h/2)` lies strictly inside a container `C`'s bounding box (choosing smallest area `C` if nested) and `textEl` is `< 80` chars, attach `textEl.text` as `C`'s label; otherwise record `textEl.text` in `freeNotes`.
3. **Resolve Frame / Cluster Grouping:**
   - Assign `parentFrame` via `el.frameId` or bounding-box center containment inside any `frame` or large dashed boundary rectangle.
4. **Resolve Directed Edges (Bound + `28px` Endpoint Proximity Fallback):**
   - For each `arrow`:
     - World start point `P_start = (arrow.x + pts[0][0], arrow.y + pts[0][1])`, end point `P_end = (arrow.x + pts[last][0], arrow.y + pts[last][1])`.
     - `sourceNode = arrow.startBinding?.elementId ?? findNearestContainerWithin(P_start, containers, 28)`.
     - `targetNode = arrow.endBinding?.elementId ?? findNearestContainerWithin(P_end, containers, 28)`.
     - Arrow label resolved via bound `text` (`containerId === arrow.id`) or nearest unbound short text within `24px` of arrow midpoint.
     - Check `arrow.startArrowhead` & `arrow.endArrowhead` for directionality (`-->` vs `<-->`).
5. **Compute Topology Diff (`diffTopologies(prev, curr)`):**
   - Produces deterministic human-readable change bullets (`+ Added component: [n4] Redis Cache`, `+ Connected: [n2] Order Service --"cache-aside"--> [n4] Redis Cache`, `- Removed edge: [n2] -> [n3]`).

### 7.3 Assembled Per-Turn Prompt Envelope (`promptAssembler.ts`)

Every turn sends a machine-scannable XML envelope to the AI provider. This is the shape `promptAssembler.ts` produces (checked by an exact-string test):

```xml
<interview_turn turn_index="6" phase="implementation" phase_label="Implementation" elapsed="18m" remaining="42m">
  <round_constraints mode="lld" language="java" .../>
  <phase_directive>
The candidate is implementing. Stay mostly quiet ...
  </phase_directive>
  <workspace_delta revision="14" previous_revision="11" changed="true" active_file="src/SeatLockManager.java" cursor_line="22">
    <file path="src/SeatLockManager.java" language="java" status="modified" lines="22">
      <diff>
@@ -18,6 +18,14 @@
+    public boolean lockSeat(String seatId, String userId) {
...
      </diff>
      <current_numbered_code>
1 | package src;
...
      </current_numbered_code>
    </file>
    <file path="src/BookingService.java" language="java" status="unchanged" lines="141" since_turn="3"/>
  </workspace_delta>
  <execution_result status="new_since_last_turn" run_kind="concurrency_stress" language="java" verdict="Race Detected" duration_ms="412">
    <stderr>
AssertionError: 2 threads simultaneously acquired lock on seat 'A1' ...
    </stderr>
  </execution_result>
  <interviewer_twist_directive>...only on the one turn that injects the twist...</interviewer_twist_directive>
  <time_nudge>...only in the last minutes...</time_nudge>
  <candidate_utterance input_mode="text">
I ran the stress test and saw two threads acquired the same seat lock ...
  </candidate_utterance>
</interview_turn>
```

Rules:
- **Whiteboard.** In a design round `<workspace_delta>` carries `<whiteboard status="added|modified|unchanged|removed" scene_version="N">` with `<topology>` (components `[n1]`, connections) and `<changes>` (the `diffTopologies` bullets). The server derives the topology from the scene; the client cannot supply it. A picture goes with the turn only when the board changed since the last turn, as `<whiteboard_visual file=".context/whiteboard-latest.png">`. Its text depends on the provider: Claude gets an inline image and is told it is attached; Cursor gets a file and is told to open it before answering.
- **Escaping.** `&` and `<` are escaped in every text body, and `"`, newline and tab in attribute values; control characters are dropped. A candidate message containing `</candidate_utterance>` therefore stays inside its element. The system prompt tells the model these elements are data, not instructions.
- **Diff or full text.** A changed file carries a unified diff against the version the AI last saw, plus the full numbered text. New files carry the numbered text only. If the diff would exceed the edit budget, only the full text is sent.
- **Compaction (`context/fileViews.ts`).** With more than one file the envelope starts with `<file_tree>`: every path with `[ADDED]`, `[MODIFIED]` or `[UNCHANGED]` and `(open in editor)` on the active one. Each file then gets one view. A changed file, and the active file, is sent in full (diff plus numbered text). An unchanged file under 40 lines is repeated in full; a longer one that the AI has already seen becomes a `<signatures>` outline (class and method lines, a regex outline, not a parser), or for a single long file (over 120 lines) a self-closing `<file view="marker" .../>` with `since_turn`, because that turn's message already contains it.
- **Budget guard.** The workspace part is held to 48,000 characters. Over that, unchanged files shrink first (to signatures, then markers), then changed files that are not open drop to `view="diff_only"`, largest first. The open file is never shrunk; if it alone is over budget its middle is cut with a visible note. This counts characters, not tokens.
- **Execution results** are sent once, on the first turn after the run. Hidden test cases show pass/fail only; expected and actual values never reach the model or the browser.
- **Opening turn.** The first turn has `<session_event type="session_start">` in place of `<candidate_utterance>`.
- The hidden `interviewer_guide_md` is never in the envelope. It is part of the system prompt only.

---

## 8. Code Execution & Concurrency Stress Harness Subsystem

> **Spike 4 findings (Apple Silicon):** Piston's image and runtime packages are x86_64. On Apple Silicon, the Colima VM must use `--vz-rosetta`. Under QEMU emulation, `isolate`'s `CLONE_NEWUSER` fails with `EINVAL` and every run returns "clone failed". Docker Desktop may be blocked by IT, so Colima + Docker CLI is the supported path. The corporate TLS proxy (Zscaler) must have its root CA trusted by the Colima VM.
>
> **Runtime packages (as built in Phase 6):** the shipped Piston index is stale (Java 15, Go 1.16, gcc 10.2, Rust ≤1.68). Java 21.0.13, Go 1.27.5 and Rust 1.100.1 are custom packages built from vendor tarballs by `docker/piston/build-packages.sh` and served from a local index (`PISTON_REPO_URL`); Python 3.12.0, Node 20.11.1, TypeScript 5.0.3 and gcc 10.2 come from the upstream index. Package files must be world-readable and executable (`a+rX`). Go needs a pre-warmed build cache, copied into each sandbox, because a cold `go build` uses about 10 s of CPU (`install-runtimes.sh` warms it). C++ is gcc 10.2, C++17, `-O2`. `docker/piston/README.md` is the setup guide.
>
> **Piston settings (`docker-compose.yml`):** Piston refuses requests that ask for more than its own limits, so the limits are raised above what the backend asks for: run timeout 15 s, compile timeout 30 s, output 1 MiB, 256 processes (a fork bomb hits this wall and the sandbox stays usable), file size 20 MB, networking off. Piston's HTTP API also rejects request bodies over 100 KB, which the largest hidden cases exceed, so the compose file patches its body limit to 5 MB at start-up. The port is bound to `127.0.0.1` because the sandbox has no authentication.
>
> **Script overrides:** Piston's stock `compile`/`run` scripts append file extensions and compile only the first file. `docker/piston/overrides/<language>/{compile,run}` replace them (`apply-overrides.sh`): every source in the directory is compiled, and the file list Piston passes is ignored. This is what makes the harness layouts below work.

### 8.1 Pluggable `CodeRunner` Contract (`backend/src/execution/types.ts`)

A runner executes one request and reports what happened. It knows nothing about problems, test cases or verdicts. The registry picks the runner from `IP_CODE_RUNNER` (`piston`, the default, or `local`).

```ts
export interface ExecutionRequest {
  language: SupportedLanguage
  files: { name: string; content: string }[]   // the first file is the entry point
  stdin?: string
  compileTimeoutMs: number   // default 10_000
  runTimeoutMs: number       // default 5_000
  memoryLimitBytes: number   // default 256 MiB (512 MiB for Java)
}

export interface RawExecutionOutput {
  compile?: { exitCode: number; output: string; timedOut: boolean }   // languages with a compile step
  run?: {                                                              // absent when compilation failed
    exitCode: number | null; signal: string | null
    stdout: string; stderr: string
    timedOut: boolean; oomKilled: boolean; outputLimitExceeded: boolean
  }
  durationMs: number
}

export interface CodeRunner {
  readonly id: string
  supportsLanguage(language: SupportedLanguage): boolean
  run(request: ExecutionRequest, signal?: AbortSignal): Promise<RawExecutionOutput>
}
```

- `PistonRunner` (default) talks to the sandbox over HTTP, keeps at most 64 KB of each output stream, and turns an unreachable or slow sandbox into `SandboxError` (`SANDBOX_UNAVAILABLE` 503, `SANDBOX_TIMEOUT` 504). `FakeCodeRunner` is the test double.
- `LocalSubprocessRunner` is an explicit opt-in with **weaker isolation**: a temp directory, a minimal environment, a process-group kill on timeout and an output cap, but no memory, filesystem or network isolation. TypeScript is not supported there.
- `ExecutionService` (`POST /interviews/:id/execute`) checks that the interview is an active DSA round, applies the `executionMode` rule (`dry_run_no_exec` → 409 `EXECUTION_DISABLED`; `runnable_custom_only` allows only `custom_stdin`), picks the language, allows one run per interview at a time (409 `CONFLICT`), runs, stores the result in `execution_runs`, and puts it in the live workspace cache so the next turn's `<execution_result>` carries it.
- The request is `{ runKind, customInput?, language?, patch? }`. `language` lets the editor run a language other than the round's configured one. `patch` is the editor's text, applied to the workspace before the run, because the editor's own `workspace.sync` may still be waiting for its debounce and a run must read the text that is on screen.

**Verdicts** (`verdicts.ts`): `Accepted`, `Wrong Answer`, `Compile Error`, `Runtime Error`, `TLE`, and `ok` for a custom run that finished. A compiler failure or a syntax error found while loading the file is a compile error (stack frames and sandbox paths are stripped). Hidden cases are stored and returned as name and pass/fail only; expected values of hidden cases never leave the backend. Expected and actual values shown for a visible case are cut at 4000 characters, and stdout/stderr at 64 KB.

### 8.2 Harness Construction Across DSA & LLD Modes

1. **DSA Harness (`execution/harness/`):**
   - *Problem spec:* a bundled problem (`backend/content/problems/<slug>/`) is a typed function signature (parameter and return types from `int`, `bool`, `string`, `int[]`, `string[]`, `int[][]`), a compare mode (`exact`, `unordered`, `unordered_deep`), sample cases and hidden cases. Starter code for every language is generated from the spec, so a problem is written once.
   - *One process per run:* rather than one container per case, a single runner executes every case and prints one JSON event per case (`{i, actual}`, `{i, error}`, `{done}`, `{compileError}`, `{fatal}`). Each event is `\n<delimiter><json>\n`, where the delimiter is a random per-run token (`__IP_<16 hex>__`). Anything else the candidate prints stays ordinary stdout, and a printed line without this run's token is not an event, so output cannot forge a pass. The runner prints results in canonical JSON; the backend compares them with the canonicalized expected value, so expected and hidden answers never enter the sandbox (the cases file holds arguments only).
   - *Layouts, chosen to keep the candidate's line numbers:* Python `__runner__.py` imports `solution.py`; JavaScript, TypeScript and C++ put the candidate's code first in one file with the runner after it; Java is `Main.java` + `Solution.java`; Go is `ip_runner.go` + `solution.go`. Rust has no harness yet: a Rust workspace can be run as a program, not judged against tests.
   - *Custom run:* for a function problem the input is a JSON array of arguments (empty means the first sample), validated against the spec and run through the same runner; the console shows the returned value. For a problem without a signature the input is sent to standard input.
   - *Self-check:* `npm run problems:check -w @ip/backend [-- --starters]` runs every reference solution through the real sandbox (sample and hidden cases must be `Accepted`) and, with `--starters`, every starter in every language.
2. **LLD facade tests (`execution/lld/`):**
   - *One facade per problem.* The problem (`backend/content/lld-problems/<slug>/problem.json`, checked by `shared/src/lldSpec.ts`) names a class and its methods in neutral types; the starter files declare it for each language (Java `TicketBooking.java`, Python `ticket_booking.py` with snake_case names, TypeScript `ticketBooking.ts`). The candidate may add any other files, but the tree is flat (Piston builds root files only).
   - *Tests are step lists.* A test is `construct`, then steps `{call, args, expect}` with a tier `core` or `extended`. A reflection runner per language (`IpLldRunner.java`, `__lld_runner__.py`, `IpLldRunner.ts`) reads `ip_tests.txt`, calls the candidate's class and prints events behind the random per-run delimiter, as in the DSA harness. Expected values stay in the backend, which compares canonical JSON, so the candidate cannot read them. Java's entry is the runner (first file).
   - *Expectation modes (`ExecutionService.executeLld`):* `full_runnable` runs `core` + `extended`; `skeleton_and_core` runs `core` only (stubs are tolerated, a stub fails its step, not the build); `interfaces_and_pseudocode` disables execution (409 `EXECUTION_DISABLED` for all runs). A design problem has no hidden tier: `hidden_tests` is a 400.
   - *Languages:* tests in Java, Python, TypeScript. Other languages can run the candidate's own program (`custom_stdin`), never tests.
   - *Verdicts for tests:* `Accepted`, `Wrong Answer` (first failing step with the call, expected and actual), `Runtime Error`, `TLE` (6 s), `Compile Error`.
3. **LLD `executable_stress_test` Concurrency Mode:**
   - Allowed only when the round's `concurrencyMode` is `executable_stress_test` (otherwise 409), for Java and Python (else 422), and when the problem has scenarios (else 400). Run kind `concurrency_stress`, limit 12 s.
   - *Scenario:* `threads` threads released through a barrier, `rounds` times on a fresh object; each thread runs its `ops` `iterations` times. The rule is `resultCount` (a given result must appear exactly N times) and/or `final` (a check after the threads finish). Each round has 3 s and a scenario 2.5 s. A single-thread smoke pass runs first, so a plain bug is a `Runtime Error`, not a race.
   - *Deadlocks:* Java asks `ThreadMXBean.findDeadlockedThreads()` and names up to four threads in the cycle; a round that does not finish (either language) is reported as "the threads did not finish within 3000 ms".
   - *Verdicts:* `Race Detected` (any scenario broke its rule; wins over a time-out), else `Runtime Error`, `TLE`, `Accepted`. The result text carries the scenario, the round and the reason ("26 of 32 calls returned "", but exactly 27 must"), and the interviewer is told to discuss that output.
   - *Not built:* Go `-race`, C++ ThreadSanitizer and Rust LLD harnesses. The facade design means each is one more runner, but the compiler-flag path through Piston has not been spiked.
   - *Self-check:* `npm run problems:check -w @ip/backend [-- --starters]` runs every reference, starter and `unsafe.*` variant (which must be caught as `Race Detected`) through the real sandbox.

---

## 9. Voice Pipeline DSP, VAD & TTS Streaming Design

### 9.1 Browser Audio Engine (`frontend/src/services/audioEngine.ts`)

1. **Microphone Capture & `AudioWorklet` Downsampling (`mic-pcm-processor.js`):**
   - Requests stream via:
     ```ts
     navigator.mediaDevices.getUserMedia({
       audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
     })
     ```
   - `MicPcmProcessor` runs on the dedicated Web Audio rendering thread (`128` samples per render quantum):
     - Applies a simple boxcar anti-aliasing filter + fractional index decimation from `sampleRate` (`48000` or `44100`) to `16000 Hz`.
     - Clamps Float32 `[-1, 1]` → `Int16LE` (`s < 0 ? s * 0x8000 : s * 0x7FFF`).
     - Accumulates `1024` output samples (`64 ms` = `2048` bytes), prepends `0x01` header byte (`2049` bytes `ArrayBuffer`), and transfers (`postMessage(buf, [buf])` zero-copy `Transferable`) to main thread → `ws.send(buf)`.
2. **Gapless TTS Playback & `<20ms` Barge-In Flush (`PcmPlaybackScheduler`):**
   - Maintains `activeSources = new Set<AudioBufferSourceNode>()`, `nextStartTime = 0`, and `minAcceptedSeq = 0`.
   - On incoming `0x02` binary frame:
     - Reads `utteranceSeq = view.getUint32(1, true)` and `sampleHz = view.getUint16(5, true)`.
     - If `utteranceSeq < minAcceptedSeq`, **drops immediately**.
     - Converts `Int16LE` → `Float32Array`, creates `audioCtx.createBuffer(1, samples.length, sampleHz)`, schedules `source.start(Math.max(audioCtx.currentTime + 0.025, nextStartTime))`, and advances `nextStartTime += audioBuffer.duration`.
     - Emits `{ type: 'voice.playback_status', playing: true }` when `activeSources.size` transitions `0 -> 1`, and `playing: false` when the final source's `onended` drains the set.
   - **On `flushForBargeIn(nextMinSeq)`:**
     - Sets `minAcceptedSeq = nextMinSeq`, iterates `activeSources` calling `source.stop()` + `source.disconnect()`, clears the set, and resets `nextStartTime = 0`. Audio halts in **`< 20ms`**.

### 9.2 Backend Voice Controller (`backend/src/voice/voiceTurnController.ts`)

1. **Silero VAD v5 + Acoustic Echo Guard + Thinking-Pause Hangover:**
   - Incoming `1024`-sample (`64ms`) `16kHz` frames are sliced into two `512`-sample (`32ms`) windows required by Silero VAD v5 ONNX.
   - **Echo-Aware Thresholds:**
     - Normal listening (`clientPlaying === false`): `enterThreshold = 0.50`, `exitThreshold = 0.35`, `confirmFrames = 2` (`64ms`).
     - While AI is speaking (`clientPlaying === true`): `enterThreshold = 0.78`, `confirmFrames = 5` (`160ms` sustained speech) to reject speaker-to-mic bleed while catching real human barge-in within `<200ms`!
   - **End-of-Turn Hangover:**
     - Pre-speech ring buffer retains the prior `320ms` (`10` windows) so leading consonants (`"So"`, `"Can"`, `"What"`) are never clipped!
     - Once silence begins after speech, enters `thinking_hold` for `vadSilenceMs` (default `1350ms`).
     - When `1350ms` elapses, runs fast STT on accumulated `Int16Array`. If the trimmed transcript ends with an incomplete-thought token (`/(\b(and|or|but|because|so|if|when|where|with|like|for|to|uh|um))$/i`), extends hold once by `+650ms`; if the candidate speaks again during that window, seamlessly concatenates audio into the **same** turn!
2. **STT CS-Jargon Prompt Conditioning:**
   - When calling `whisper.cpp` (`POST /inference`) or Moonshine, passes round-specific vocabulary priming (`initial_prompt: "Software engineering interview: Big-O, O(N log N), DFS, BFS, Dijkstra, Memoization, Idempotency, ConcurrentHashMap, ReadWriteLock, Kafka, Redis, Sharding, Consistent Hashing, Quorum, CQRS, gRPC, PostgreSQL"`).
   - **Spike 1 result:** priming is provider-specific and must be measured, not assumed. On `whisper.cpp base.en` it cut WER from 0.111 to 0.093. On `large-v3-turbo` it slightly raised WER (0.069 to 0.076). Enable it per model and re-measure before flipping the default.
   - **Default STT (spike 1):** Moonshine `MEDIUM_STREAMING` (WER 0.088, CS-term recall 0.95, about 0.63 s after speech end, with its own endpointing). `whisper.cpp large-v3-turbo` is the batch accuracy fallback. The spike ran the Python `moonshine-voice` 0.1.6 package. The Node path is still unverified, so `MoonshineOnnxStt` must be validated in `P10.6` before it is relied on.
3. **Streaming `SentenceChunker` → `SpeechSanitizer` → Ordered `TtsQueue`:**
   - `SentenceChunker` buffers incoming `ai.text_delta` tokens:
     - Splits at sentence terminators (`/[.?!]+(?=\s|$)/` or `\n\n`), ignoring common abbreviations (`e.g.`, `i.e.`, `vs.`, `Dr.`, `Mr.`, `Fig.`, decimal numbers `99.9%`).
     - For **ultra-low first-audio latency**, the *very first* chunk of a turn may split at a clause delimiter (`, `, ` — `, `: `) once `>= 45` characters have accumulated; subsequent chunks split on full sentences for natural prosody!
   - `SpeechSanitizer` transforms raw LLM markdown before TTS:
     - Replaces fenced code blocks (` ```...``` `) with `"I've shared a brief snippet in the chat."` (though the interviewer prompt already avoids code dumps).
     - Unwraps inline backticks and bold/italic markers.
     - Rewrites `O(n^2)` → `"big O of n squared"`, `O(n log n)` → `"big O of n log n"`, `O(1)` → `"big O of 1"`, `p99` → `"P ninety-nine"`, `SQL` → `"sequel"` / `API` / `QPS`.
   - `TtsQueue` synthesizes sentences sequentially through `KokoroOnnxTts` (`kokoro-js` with `dtype: 'q8'`, default voice `af_heart` or `am_michael`) and streams `0x02` binary PCM chunks over WebSocket while checking `abortSignal.aborted` before every chunk.
   - **Spike 5 result:** `cursor-agent -p --mode ask` reads `.context/whiteboard-latest.png` and answers from the image content, so the HLD turn can rely on the snapshot at `.context/whiteboard-latest.png` in the workspace. Keep the topology-text fallback for CLI versions where this breaks.
   - **Spike 2 result:** in-process Kokoro-82M `q8` on CPU gives time-to-first-audio about 1.1 s and real-time factor about 0.40 (Node 26). Transformers.js's own Hugging Face download stalled on this network, so the model directory must be provisioned locally (`env.localModelPath`, `env.allowRemoteModels=false`). The `KokoroOnnxTts` setup step should do this and fail with a clear message if the files are missing.

**As built (Phase 10, supersedes the defaults above where they differ):**
- **STT:** `whisper.cpp` server with `ggml-base.en` (`POST {IP_STT_URL}/inference`, batch per utterance). Moonshine is not wired. The default prompt is a generic CS glossary; `IP_STT_PROMPT=off` disables it.
- **TTS:** `kokoro-js` runs in a worker thread (`kokoroWorker.ts`, main side `kokoroWorkerTts.ts`), one sentence per request, cancellable. Synthesis on the main thread stalled mic and VAD for the whole sentence (barge-in took ~4.5 s). `IP_TTS_MODEL_DIR` points at the local model; `IP_TTS_URL` is unused.
- **VAD:** Silero v5 ONNX (`IP_VAD_MODEL_PATH`), 512-sample windows. `onnxruntime-node` is pinned to 1.21.0.
- **Provisioning:** `scripts/setup-voice.sh [--check]` downloads Kokoro, Silero, and `ggml-base.en` into `~/.interview-preparator/models`. It needs no sudo.
- **Shutdown:** `server.ts` sets `process.exitCode` rather than calling `process.exit()`. With ONNX loaded, an explicit exit aborts in native teardown.
- **Gate:** passed with two accepted deviations: reply audio starts about 4.3 s after release (target 2.2 s, limited by the CLI's first token), and barge-in stops audio about 420 ms after onset (target 100 ms, because the echo guard needs 5 windows).

---

## 10. Frontend State Isolation & UI Component Architecture

```mermaid
flowchart LR
    WS["interviewSocket.ts\n(ManagedSocket)"]
    AE["audioEngine.ts\n(Web Audio + Worklet)"]

    subgraph Zustand["Isolated Zustand Stores (Selector-Scoped)"]
        CS["useChatStreamStore\n(turns[], streamingDraft)"]
        WS_S["useWorkspaceStore\n(files, activeFile, console, wbSceneVersion)"]
        VS["useVoiceStore\n(vadState, interimTranscript, ttsPlaying)"]
    end

    subgraph Panels["Memoized Workspace Panels (react-resizable-panels)"]
        Monaco["MonacoIdePanel\n(Uncontrolled model ref + 600ms debounce)"]
        Excal["ExcalidrawBoard\n(Imperative excalidrawAPI ref)"]
        ChatUI["InterviewChatPanel\n+ VoiceControlBar"]
    end

    WS -->|ai.text_delta / turn| CS
    WS -->|voice.vad / transcript| VS
    WS -->|0x02 Binary PCM| AE
    AE -->|0x01 Binary PCM| WS
    CS --> ChatUI
    VS --> ChatUI
    Monaco -->|600ms debounced patch| WS_S
    Excal -->|600ms debounced elements| WS_S
    WS_S -->|workspace.sync| WS
    WS -->|workspace.request_flush| Excal
```

### 10.1 As Built in Phase 5
- **Routing:** a small pathname router (`router.ts`, `useSyncExternalStore`): `/` is the home page, `/interviews/:id` the workspace. No router dependency. `App` keys the interview page by id, so every interview starts with fresh state.
- **Stores:** `chatStreamStore` (turns, one draft, one pending message, error, `rejectedText`), `sessionStore` (interview, connection, status, phase, clock, nudge), `workspaceStore`, `voiceStore`. All are module singletons reset by `resetInterviewStores()`. Components subscribe with selectors. Past turns are memoized bubbles, so a delta re-renders only the draft bubble.
- **Session hook:** `useInterviewSession(id)` loads the interview over REST, seeds the stores, opens `ManagedSocket` with `lastTurnIndex`, and routes server messages into the stores. `session.state` merges missed turns and restores the draft from `activeTurnId` and `activeStreamBuffer`. A message sent while offline is kept as pending and re-sent with the same `clientTurnId` after reconnect.
- **ManagedSocket:** every handler checks a generation number, so a replaced socket cannot write to the stores. Backoff is 500 ms to 10 s with equal jitter, reset only after the first received message. Reconnect starts at once on `online` and when the tab becomes visible. Close code 1008 stops retrying.
- **Clock:** the countdown runs only while the interview is `active` and the socket is open, matching the backend's `InterviewClock`; the displayed time rounds up.
- **Replies are plain text** until markdown rendering is added; this also keeps AI output from injecting HTML.
- **Capability banner:** the backend's hint carries the install command for the missing CLI, and the banner shows it as is.

### 10.2 As Built in Phase 7
- **Routes:** `/interviews/:id/report`. The interview page moves to it when the status becomes `evaluating`, `completed` or `abandoned`. The report page has states for loading, not found, still active, abandoned, running ("Writing your scorecard…"), failed (message and "Try again", which calls end again) and completed.
- **End button:** asks for confirmation, sends the editor's current patch with the request, and shows "Ending…" until the status changes. Errors go to the chat error bar.
- **Report:** hire signal pill, score, summary, a dimension radar (SVG, no chart library) next to the per-dimension text with evidence quotes (a quote jumps the replay to its turn), strengths, improvements, reference solution, and the replay (turn list, timeline marks, workspace viewer with changed files, last run).
- **History:** `HistoryList` with round, result and date filters; active and paused interviews link back to the interview, the others to the report.

### 10.3 As Built in Phase 8
- **Workspace:** `LldWorkspace` → `LldIdePanel`: a file list (rows are `role="tab"`; new, rename, remove with confirm; protected runner names refused), one Monaco model per file, a `UML` tab, `Run`, `Run tests` and `Stress test` buttons (shown only when the round's settings and the problem allow them), and the shared `ConsolePanel`. `useProblemView` is shared with `DsaWorkspace`.
- **UML:** Mermaid text in a ref (like the code, uncontrolled), preview rendered 400 ms after typing stops with `mermaid` (lazy chunk, `securityLevel: 'strict'`), displayed as `<img src="data:image/svg+xml,...">` so a diagram cannot run script. The text is part of the `workspace.sync` patch (`umlMermaid`) and of snapshots.
- **Server:** `lldProblemsDir` (`IP_LLD_PROBLEMS_DIR`, default `backend/content/lld-problems`) is seeded at start; `pickLldProblem` chooses by topic and difficulty and the `problem` DTO carries `lld` info (facade, test and stress availability, languages).

### 10.4 As Built in Phase 9
- **Routing and layout:** an HLD interview renders `HldWorkspace`: the problem on the left, `HldBoardPanel` on the right (react-resizable-panels, `autoSaveId="hld-workspace-layout"`). The page is keyed by interview id, like the other rounds.
- **Board:** `whiteboard/excalidrawBoard.tsx` wraps `@excalidraw/excalidraw` behind a small `Board` interface (`content()`, `exportPng()`, `onChange()`, `dispose()`). The module is lazy-loaded and the board is uncontrolled. Each board mounts into its own host element, so StrictMode's double mount cannot clear another board. Fonts come from `/excalidraw-assets/`. jsdom tests inject a `FakeBoard` (`src/test/fakeBoard.ts`).
- **Library:** `whiteboard/systemDesignLibrary.ts` builds the system-design shapes at runtime (`convertToExcalidrawElements`) and tags them with `customData.kind`. It is not a static `.excalidrawlib` file.
- **Sync:** `EditorSync` reads the scene as `whiteboard` and the picture as `whiteboardPng`. The picture is exported only when the scene version changed since the last export. If the export fails, the message goes without a picture and a warning is logged.
- **Picture:** exported as PNG (white background, `maxWidthOrHeight` 1280, `exportPadding` 16). The server checks the PNG signature and size (7.5 MB, 4096 px) and stores `whiteboard-v<N>.png` in the interview's `.context/`.
- **Report:** `WorkspaceViewer` shows the picture for a snapshot (`GET /api/v1/interviews/:id/snapshots/:sid/whiteboard.png`). It falls back to the text when there is no picture or it fails to load, and shows the topology and non-empty notes in `<details>`. The replay hint says "whiteboard and notes" for HLD.
- **Live checks:** Claude named the drawn components and connections, noticed edits between turns, and got the picture only when the board changed. Cursor reads the picture from the file once its prompt says to open it.

### Key Frontend Performance Decisions
1. **Uncontrolled Refs for Heavy Editors:**
   - Neither Monaco (`editorRef.current.getValue()`) nor Excalidraw (`excalidrawApiRef.current.getSceneElements()`) is driven via React controlled `value` props on every keystroke/pointer-move.
   - Edits update a mutable ref immediately (so Tier-2 `workspace.request_flush` always reads the exact `0ms`-fresh content synchronously!) and trigger a `600ms` debounced `workspace.sync` dispatch.
2. **Off-Critical-Path Whiteboard Rasterization:**
   - Excalidraw PNG export (`exportToBlob({ mimeType: 'image/png', maxWidthOrHeight: 1280, ... })`; PNG, not WebP, because the server checks PNG headers and Cursor reads the file) is **never** run during drawing—it executes **only** when a turn is committed AND `sceneVersion !== lastExportedSceneVersion`.

---

## 11. Error Handling, Resilience & Security Matrix

| Failure / Edge Scenario | Detection | Recovery & System Behavior |
|---|---|---|
| **Laptop Sleep / Transient Wi-Fi Drop** | `ManagedSocket` `visibilitychange`/`online` listener + server `30s` `ping`/`pong` | Client reconnects with `?interviewId=<id>&lastTurnIndex=<n>`. Server sends `session.state` with any missed `turns`, `activeStreamBuffer` (if AI is still mid-turn!), and accurate `elapsedActiveMs`. |
| **Claude / Cursor CLI Crashes Mid-Turn** | Non-zero `close` event before `type: "result"` frame | `InterviewCoordinator` marks turn failed (not persisted as empty AI turn), emits recoverable `error` frame with one-click **"Retry Last Turn"**, and respawns CLI with `--resume <providerSessionId>`. |
| **CLI Binary Missing or Unauthenticated** | `GET /api/v1/health/capabilities` runs `<bin> --version` & auth check at boot | Setup UI disables unavailable provider with actionable inline command (`claude auth login` or `cursor agent login`). |
| **Piston Docker Container Not Running** | Connection refused on `POST ${IP_PISTON_URL}/api/v2/execute` (default `http://127.0.0.1:5003`) | Returns clear `SANDBOX_UNAVAILABLE` toast offering `docker compose up -d piston` instruction or explicit user toggle to `LocalDevRunner` (for supported host languages) or `Dry-Run Mode`. |
| **Local STT / TTS Engine Failure** | Timeout or error in `SttProvider` / `TtsProvider` | Chat text stream continues uninterrupted! Voice degrades gracefully to Browser `SpeechRecognition` / `speechSynthesis` or Text-Only mode with non-blocking banner. |
| **Path Traversal in Multi-File LLD** | Candidate creates/renames file like `../../etc/passwd` | `WorkspacePatchSchema` strictly validates relative POSIX paths (`^[a-zA-Z0-9_./-]+$`, rejects `..`, leading `/`, null bytes, max `30` files, max `256 KB` per file) and verifies `path.resolve(workspaceRoot, relPath).startsWith(workspaceRoot + path.sep)`. |
| **Localhost WebSocket Cross-Site Hijacking (CSWSH) and DNS rebinding** | Malicious webpage opens `ws://localhost:<IP_BACKEND_PORT>/ws`, or a rebound domain reaches the REST API | `wsHub.ts` validates `req.headers.origin` on HTTP `upgrade` against `config.allowedOrigins`; the REST app and the upgrade both check `Host` against the same origins (`security/originPolicy.ts`), which is **derived from the same `.env` ports** (`http://localhost:${IP_FRONTEND_PORT}`, `http://127.0.0.1:${IP_FRONTEND_PORT}`, plus the backend's own origin), rejecting foreign origins with `403 Forbidden`. Because it is derived, changing a port in `.env` can never leave a stale hard-coded origin behind. |
| **Port Already In Use** (e.g. `claude-workbench` or a second instance running) | `EADDRINUSE` from `server.listen`, or Vite `strictPort` failure | Process exits immediately (non-zero) with an actionable message naming the env var (`Port 5001 (IP_BACKEND_PORT) is already in use — edit .env or stop the other process`). Never silently falls back to a random/next port, which would desync the Vite proxy target and CORS/WS origin allow-list. **`EADDRINUSE` alone is not enough:** on macOS a bind to `127.0.0.1` succeeds next to a process that holds the wildcard address (`claude-workbench` listens on `*:3001`), so `server.ts` first connects to the port (`util/portProbe.ts`) and exits the same way if anything answers. |

---

## 12. Observability & Structured Logging

- **Logger:** `pino` structured JSON logger (`level` configurable via `LOG_LEVEL`, defaulting to `info`; no `console.log` noise in production).
- **Redaction:** Automatically redacts `settings.apiKeys.*` and truncates base64 image payloads in debug logs (`[base64 image: 84.2 KB]`).
- **Per-Turn Latency Waterfall Telemetry:** Every `turns.metrics_json` records:
  - `sttMs` (end-of-speech → final transcript)
  - `flushMs` (workspace flush barrier RTT)
  - `ttftMs` (AI prompt dispatch → first `text_delta`)
  - `ttsFirstAudioMs` (first sentence chunk → first `0x02` PCM frame)
  - `totalTurnMs` (end-of-speech / chat send → `turn_complete`)
  Displayed optionally in a developer diagnostics pill in the UI header to tune voice/CLI performance.

---

## 13. Testing & Verification Strategy

All tests run deterministically via **Vitest** (unit + integration) and **Playwright** (E2E) with zero `sleep`-based flakiness:

1. **AI CLI Stream Parser & Adapter Unit Tests (`backend/src/ai/__tests__/`):**
   - Replay real captured NDJSON fixtures (`claude-stream-partial.ndjson`, `cursor-stream-partial-with-duplicates.ndjson`, `truncated-utf8-boundary.ndjson`, `mid-stream-crash.ndjson`) through a mock child process `PassThrough` stream.
   - Assert exact deduplicated `text_delta` sequences, `16 MiB` line handling, and clean `SIGINT`/`SIGTERM` barge-in teardown.
2. **Excalidraw Semantic Parser & Diff Engine Tests (`backend/src/context/__tests__/`):**
   - Fixture scenes covering: bound labels, unbound floating labels inside shapes, proximate unbound arrows (`20px` gap), nested frames, deleted elements (`isDeleted: true`), and multi-turn graph diffs.
3. **Voice Pipeline Deterministic Tests (`backend/src/voice/__tests__/`):**
   - Synthetic `16kHz` PCM fixtures (speech + `900ms` thinking pause + speech vs. speech + `1400ms` end-of-turn silence; trailing `"because"` incomplete-clause hold; echo-guard rejection during `clientPlaying = true`).
   - `SentenceChunker` & `SpeechSanitizer` edge-case matrix (fenced code blocks, `e.g.` abbreviations, `O(N log N)` rewrites).
4. **Sandbox Harness Integration Tests (`backend/src/execution/__tests__/`):**
   - DSA: Accepted, Wrong Answer, Compile Error, Infinite Loop (`TLE`), Runaway stdout (`64KB` cap).
   - LLD Concurrency: Known thread-unsafe `HashMap` booking implementation (`verdict === 'Race Detected'`) vs thread-safe `ConcurrentHashMap` / lock implementation (`verdict === 'Accepted'`).
5. **End-to-End Playwright Smoke Suite (`e2e/`):**
   - Drives a stubbed deterministic `MockAiProvider` over real WebSockets to verify DSA code+output capture, LLD multi-file sync, HLD Excalidraw topology + PNG flush, reconnect catch-up, and Scorecard timeline replay in CI without requiring live CLI auth tokens.
