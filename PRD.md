# Product Requirements Document (PRD): Interview Preparator

**Document Status:** Draft v1.0  
**Date:** December 14, 2026  
**Repository:** `interview-preparator`  
**Target Platform:** Web Application (React + TypeScript Frontend, Node.js + TypeScript Backend, Optional Local Python/ONNX Voice & Docker Execution Sidecars)

---

## 1. Executive Summary & Vision

**Interview Preparator** is an AI-powered, interactive software engineering mock interview platform that simulates realistic technical and behavioral interview loops end-to-end. Unlike static problem judges (LeetCode) or generic chat assistants that prematurely reveal answers, Interview Preparator pairs **purpose-built technical workspaces** (code IDE + sandboxed runner, multi-file OOP editor, infinite system design whiteboard) with a **context-aware AI Interviewer** over **real-time text and optional bi-directional voice**.

On every candidate message—whether typed in chat or spoken aloud—the backend automatically captures and synthesizes the live workspace state (e.g., current code, compiler/test outputs, multi-file class hierarchy, whiteboard architecture graph + visual snapshot, estimation notes) and streams it to the AI Interviewer.

To enable zero-API-cost operation out of the box, the backend launches and communicates with locally installed **Claude Code CLI (`claude`)** and **Cursor Agent CLI (`cursor-agent` / `agent`)** processes via structured NDJSON streaming, behind a clean **AI Provider Abstraction** designed to plug in API-key-based cloud LLMs (Anthropic, OpenAI, Gemini) and local models (Ollama) in the future without touching orchestration or UI code.

### 1.1 Goals
1. **Realistic Multi-Round Simulation (v1):** Support **DSA / Coding**, **Low-Level Design (LLD)**, and **High-Level System Design (HLD)** rounds with deep per-round configurability.
2. **Extensible Round Architecture:** Plugin-based round registry enabling seamless addition of **HR / Behavioral**, **Hiring Manager**, **Debugging**, and **Code Review** rounds in v2+.
3. **Automatic Workspace Context Synchronization:** Every text or voice turn sent by the candidate automatically bundles relevant workspace artifacts (code + stdout/stderr/test verdicts in DSA/LLD; whiteboard scene topology + visual snapshot + design notes in HLD) with smart diffing to keep latency and token usage low.
4. **CLI-First, API-Ready AI Engine:** First-class headless streaming integration with `claude` CLI and `cursor-agent` CLI (building on proven session pinning and WebSocket patterns from `claude-workbench`, **without** any VM/SSH/git-worktree complexity), extensible to SDK/API-key providers.
5. **Optional Low-Latency Voice Mode:** Seamless Speech-to-Text (STT) and Text-to-Speech (TTS) pipeline supporting both Push-to-Talk (PTT) and hands-free Voice Activity Detection (VAD) with barge-in interruption, prioritizing zero-key local/self-hosted models (e.g., Moonshine / Whisper / Parakeet + Kokoro-82M) and extensible to cloud voice APIs.
6. **Actionable Post-Interview Feedback:** Structured rubric evaluation (hire signal, dimension scores, timeline annotations, missed edge cases, and optimal reference comparison) at the end of every session.

### 1.2 Explicit Non-Goals (v1)
- **No Remote VM / SSH / Git Worktree Management:** Unlike `claude-workbench`, all backend orchestration runs locally on the host machine (with local Docker/process sandboxing for untrusted candidate code execution).
- **No Raw Terminal (`xterm.js` / `tmux`) Exposure to Candidates:** Candidates interact through a clean Interview Chat + Voice UI and structured IDE/Whiteboard panels—never a raw CLI terminal prompt.
- **No Live Human-to-Human Video Conferencing (v1):** Focus is strictly AI-led mock interviews for solo candidate preparation.

---

## 2. User Personas & End-to-End User Journey

### 2.1 Target Personas
- **Early-Career / Mid-Level SWE (SDE-1 / SDE-2):** Focused on timed DSA fluency, dry-running edge cases aloud, clean OOP/SOLID structure in LLD, and foundational HLD component design.
- **Senior / Staff SWE (SDE-3 / Staff / Principal):** Focused on concurrency/thread-safety in LLD, deep distributed-systems trade-offs, failure modes, multi-region scaling, and Hiring Manager / Behavioral leadership rounds.

### 2.2 Core User Journey
1. **Configure Round:** Candidate selects Round Type (`DSA`, `LLD`, `HLD`), customizes round-specific parameters (e.g., LLD with `skeleton_and_core` code expectation + `executable_stress` concurrency testing), chooses AI Provider (`Claude CLI` or `Cursor Agent CLI` + model), and toggles **Voice Mode** (`Text Only`, `Push-to-Talk`, or `Hands-Free VAD`).
2. **Briefing & Problem Presentation:** Session opens in a resizable multi-panel workspace. The AI Interviewer introduces itself, presents the problem statement (intentionally ambiguous in LLD/HLD so the candidate must gather requirements!), and starts the round timer.
3. **Interactive Execution & Probing:**
   - Candidate asks clarifying questions, writes code or sketches architecture, runs tests/code, and explains trade-offs via chat or voice.
   - On every turn, the backend packages the candidate's utterance + live workspace delta and streams the AI Interviewer's response (text tokens + optional sentence-chunked TTS audio).
   - The AI Interviewer acts like a calibrated human interviewer: nudging when stuck, challenging suboptimal complexity or single points of failure, injecting mid-round requirement twists (if configured), and keeping time across interview phases.
4. **Wrap-Up & Scorecard:** When the candidate ends the round or time expires, the AI transitions to `Evaluation Mode` and generates a comprehensive, persisted **Interview Report Card** with replayable snapshots.

---

## 3. Functional Requirements: Interview Rounds & Configuration Matrix

To avoid hardcoding round logic across the stack, each round type implements a declarative **`RoundBlueprint`** contract specifying:
- `configSchema` (Zod schema used for both backend validation and dynamic frontend setup form generation)
- `workspaceLayout` (which UI panels mount and their default split ratios)
- `contextCollector` (how workspace state + diffs are extracted per turn)
- `phaseStateMachine` (time-boxed interview stages and interviewer behavior prompts)
- `evaluationRubric` (scoring dimensions and weights)

---

### 3.1 Round 1: DSA / Algorithmic Coding (`dsa`)

#### Workspace Panels
- **Left Panel (25%):** Problem Description (Markdown + LaTeX math), Constraints, Sample Examples, Scratchpad for Time/Space Complexity notes.
- **Center Panel (45%):** Monaco Code Editor (syntax highlighting, bracket matching, configurable IntelliSense level: `minimal` interview-realistic vs `standard`), Language Selector, Run Code & Run Sample Tests buttons, Bottom Console Tabs (`Test Results`, `Custom Stdin`, `Stdout / Stderr`).
- **Right Panel (30%):** AI Interviewer Chat + Voice Controls (waveform/VAD indicator, PTT button, mute TTS, barge-in stop) + Round Timer & Phase Indicator.

#### Configuration Options (`DsaRoundConfig`)
| Parameter | Options / Type | Default | Behavioral Impact |
|---|---|---|---|
| `difficulty` | `easy` \| `medium` \| `hard` \| `adaptive` | `medium` | Problem selection & follow-up escalation |
| `topics` | Multi-select (`arrays`, `graphs`, `dp`, `trees`, `tries`, `heaps`, `sliding_window`, `backtracking`, `surprise_me`) | `surprise_me` | Filters curated problem bank or AI-generated problem |
| `language` | `python` \| `typescript` \| `javascript` \| `java` \| `cpp` \| `go` \| `rust` | `python` | Sets editor grammar, starter template, and sandbox runtime |
| `executionMode` | `runnable_with_tests` \| `runnable_custom_only` \| `dry_run_no_exec` | `runnable_with_tests` | Enables full test harness, raw REPL stdout only, or disables Run button entirely (Google-style doc/dry-run interview) |
| `problemSource` | `curated_bank` \| `ai_generated` \| `custom_paste` | `curated_bank` | Avoids memorizing exact wordings or lets user practice a specific prompt |
| `questionStructure` | `single_with_followups` \| `two_questions` | `single_with_followups` | Controls pacing across the duration |
| `interviewerStyle` | `coaching` \| `faang_neutral` \| `stress_bar_raiser` | `faang_neutral` | Adjusts hint generosity and tone |
| `hintPolicy` | `proactive_on_stall` \| `on_request_only` \| `strict_none` | `on_request_only` | Governs whether AI offers hints if candidate stalls |
| `durationMinutes` | `30` \| `45` \| `60` | `45` | Drives phase pacing alerts (Clarify -> Approach -> Code -> Dry Run -> Follow-up) |

---

### 3.2 Round 2: Low-Level Design / Machine Coding (`lld`)

LLD interviews vary wildly across companies—from 45-minute OOP/interface modeling discussions to 90-minute executable machine-coding rounds with multi-threaded race conditions. First-class configurability here is a core differentiator.

#### Workspace Panels
- **Left Panel (22%):** Problem Prompt, Clarified Requirements Checklist (editable by candidate), File Explorer Tree (`src/`, `models/`, `interfaces/`, `services/`, `tests/`).
- **Center Panel (48%):**
  - **Tab 1 — Multi-File Code IDE:** Tabbed Monaco Editor supporting multiple files.
  - **Tab 2 — Class / Sequence Diagrammer:** Split Mermaid.js live UML class/sequence diagram editor **or** Excalidraw canvas (optional per config).
  - **Bottom Drawer:** Build/Test Runner Console & Concurrency Stress-Test Output.
- **Right Panel (30%):** AI Interviewer Chat + Voice Controls + Timer.

#### Configuration Options (`LldRoundConfig`)
| Parameter | Options / Type | Default | Behavioral Impact |
|---|---|---|---|
| `codeExpectation` | `full_runnable` \| `skeleton_and_core` \| `interfaces_and_pseudocode` | `skeleton_and_core` | **Crucial:**<br>• `full_runnable`: All classes, driver `main`, and unit tests must compile and pass.<br>• `skeleton_and_core`: Clean interfaces, data models, and core business logic implemented; secondary/CRUD helpers may remain empty stubs/`TODO`s without penalty.<br>• `interfaces_and_pseudocode`: Execution disabled; AI evaluates API contracts, class relationships, SOLID adherence, and pseudocode flows. |
| `concurrencyMode` | `none` \| `conceptual_discussion` \| `executable_stress_test` | `conceptual_discussion` | • `none`: Single-threaded scope.<br>• `conceptual_discussion`: AI probes race conditions, lock granularity (`ReadWriteLock`, CAS, optimistic locking, deadlocks) on the candidate's code.<br>• `executable_stress_test`: Sandbox runs multi-threaded contention harness (`go test -race`, Java `ExecutorService` + `CountDownLatch`, Python `ThreadPoolExecutor`, C++ `-fsanitize=thread`). |
| `umlExpectation` | `optional` \| `required_before_code` \| `code_only` | `optional` | Controls whether AI asks for class/entity diagrams before coding |
| `extensibilityTwist` | `boolean` | `true` | At ~65% elapsed time, AI injects a realistic requirement change (e.g., *"Now support surge pricing and split payments"*) to evaluate Open/Closed Principle & Strategy/Decorator patterns |
| `focusAreas` | Multi-select (`solid`, `design_patterns`, `concurrency`, `error_handling`, `in_memory_indexing`, `clean_testing`) | `['solid', 'design_patterns']` | Weights interviewer probing and final rubric |
| `language` | `java` \| `python` \| `typescript` \| `cpp` \| `go` \| `rust` | `java` | Sets multi-file project scaffold and build runner |
| `durationMinutes` | `45` \| `60` \| `90` | `60` | Machine coding rounds typically use 60–90 mins |

---

### 3.3 Round 3: High-Level System Design (`hld`)

#### Workspace Panels
- **Left / Center Main Panel (70%) — Tabbed or Split Design Surface:**
  - **Architecture Whiteboard (Primary):** Embedded **Excalidraw** infinite canvas pre-loaded with a **System Design Component Library** (Client, CDN, DNS, L4/L7 Load Balancer, API Gateway, Microservice, Redis/Memcached, SQL Primary/Replica, Sharded NoSQL, Kafka/RabbitMQ, S3 Object Store, Search Index, Worker Pool).
  - **Structured Design Doc Pad (Collapsible Side/Bottom Split):** Markdown + code blocks organized into quick sections:
    1. *Functional & Non-Functional Requirements*
    2. *Back-of-the-Envelope (BOE) Capacity Estimations*
    3. *API Contracts (REST / gRPC / WebSocket)*
    4. *Data Model & Partitioning Schema*
- **Right Panel (30%):** AI Interviewer Chat + Voice Controls + Phase Tracker (`Requirements` → `Estimations` → `API & Data Model` → `High-Level Diagram` → `Deep Dives & Bottlenecks`).

#### Configuration Options (`HldRoundConfig`)
| Parameter | Options / Type | Default | Behavioral Impact |
|---|---|---|---|
| `targetLevel` | `l3_junior` \| `l4_mid` \| `l5_senior` \| `l6_staff` | `l5_senior` | Calibrates depth: L4 focuses on clean APIs, DB schema, basic scaling; L5 demands trade-offs, consistency models, partitioning, hotspots; L6+ probes multi-region active-active, tail-latency amplification, cost efficiency, migration/operational blast radius |
| `domainCategory` | `read_heavy` \| `write_heavy_streaming` \| `fintech_transactional` \| `realtime_collab` \| `storage_infra` \| `ai_ml_systems` \| `surprise_me` | `surprise_me` | Selects or synthesizes domain-appropriate prompt |
| `boeEstimationDepth` | `skip` \| `light_sanity_check` \| `rigorous_math` | `light_sanity_check` | Instructs AI whether to require explicit QPS/storage/bandwidth calculations or provide numbers upfront |
| `deepDiveAreas` | Multi-select (`partitioning`, `caching`, `consistency_consensus`, `messaging_queues`, `fault_tolerance_dr`, `observability_security`) | `['partitioning', 'caching', 'fault_tolerance_dr']` | Steers second-half interviewer stress-testing ("What happens if Redis cluster loses a shard during a celebrity spike?") |
| `interviewerLedVsCandidateLed` | `candidate_led` \| `guided` | `candidate_led` | Senior rounds expect candidate to drive structure without hand-holding |
| `durationMinutes` | `45` \| `60` | `45` | Controls phase transition nudges |

---

### 3.4 Extensibility to Future Rounds (v2+ Roadmap)

Because `RoundBlueprint` decouples UI panels, context collectors, and rubrics from core session/voice/AI transport, adding future rounds requires **zero changes** to WebSocket streaming, voice pipelines, or AI adapters:

1. **HR / Behavioral Round (`hr`):**
   - *Config:* Company Culture Framework (e.g., Amazon Leadership Principles, General STAR, Conflict/Failure focus), Seniority Level, Resume + Job Description upload.
   - *Workspace Panels:* Uploaded Resume & JD Viewer + Private Bullet-Point Recall Scratchpad (optionally hidden from AI to simulate note cards, or visible in coaching mode).
   - *Behavior:* Probes vague "we" statements (*"What specifically was YOUR individual contribution?"*), drills 2–3 follow-ups deep per story, scores STAR structure and impact quantification.
2. **Hiring Manager Round (`hiring_manager`):**
   - *Config:* Past Project Deep-Dive + Role Alignment + Technical Leadership / Execution Ambiguity; Resume upload.
   - *Workspace Panels:* Architecture Whiteboard (candidate draws a real system they built in a past role!) + Resume Viewer.
   - *Behavior:* Challenges past architectural decisions, trade-offs made under deadlines, cross-team alignment, mentorship, and operational ownership.
3. **Debugging / Incident Response (`debugging`) & Code Review (`code_review`) Rounds:**
   - Pre-populated multi-file buggy repository or PR diff viewer where the candidate diagnoses root causes or writes review comments.

---

## 4. Ecosystem & Tooling Research (2026 Landscape)

### 4.1 Code Editor & Multi-File IDE (DSA & LLD)
| Tool | License | Pros | Cons | Recommendation |
|---|---|---|---|---|
| **Monaco Editor (`@monaco-editor/react`)** | MIT | Industry standard (powers VS Code, LeetCode, CoderPad); native multi-model file tabs for LLD; line decorations, diff view, configurable autocomplete suppression | Larger bundle (~2.5 MB lazy-loaded worker) | **Selected (Primary)** — Lazy-load on DSA/LLD routes; disable AI ghost-text; allow toggle between *Strict Interview Mode* (syntax only) and *Practice IDE Mode* (basic completions). |
| **CodeMirror 6 (`@uiw/react-codemirror`)** | MIT | Lightweight (~300 KB), mobile-friendly, modular | Less out-of-the-box multi-file IDE ergonomics than Monaco | Fallback if ultra-lightweight embed needed. |

### 4.2 Code Execution & Concurrency Sandboxing (DSA & LLD)
*Critical Insight:* Browser-only WASM runtimes (like Pyodide for Python or Web Workers for JS) **cannot** compile Java/C++/Go/Rust natively and **cannot** accurately test multi-threaded OS concurrency, race conditions (`go test -race`, `ThreadSanitizer`), or deadlocks required by LLD concurrency rounds.

| Engine | License | Multi-File & Concurrency Support | Ops Footprint | Recommendation |
|---|---|---|---|---|
| **Self-Hosted Piston (`engineer-man/piston`) via Docker** | MIT | Supports 50+ languages, **multi-file payloads** (`files: [{name, content}]` — ideal for LLD!), Linux `isolate` namespaces/cgroups, configurable `compile_timeout`, `run_timeout`, process count (`max_processes` up to 256 for multi-threading!). *(Note: Public Piston API restricted since Feb 2026; self-hosted Docker container is 1 command and MIT-licensed.)* | Single Docker container (`ghcr.io/engineer-man/piston`) | **Selected (Default Execution Engine)** — Clean stateless HTTP API (`POST /api/v2/execute`), native multi-file compilation, multi-thread support, zero external API keys. |
| **Judge0 CE (Self-Hosted Docker Compose)** | GPL / Open-Source | Automated batch test-case verdicts, memory/CPU time metrics, multi-file zip support, 90+ languages | Heavier stack (Server + Workers + Redis + Postgres) | **Optional Pluggable Runner (`Judge0Runner`)** for high-scale/cloud deployments. |
| **Local Subprocess Runner (`LocalDevRunner`)** | Built-in | Runs host `python3`, `node`, `go`, `javac`/`java`, `g++` in a temp directory with `ulimit` + `AbortSignal.timeout` | Zero Docker install needed for solo local laptop use; weaker isolation | **Zero-Setup Fallback** for solo local users without Docker running (guarded behind local-only warning). |

### 4.3 Whiteboard & Diagramming Tools (HLD & LLD)
| Tool | License | AI Context Extraction Capabilities | Trade-offs | Recommendation |
|---|---|---|---|---|
| **Excalidraw (`@excalidraw/excalidraw`)** | **MIT** | `onChange(elements, appState, files)` yields structured JSON with element types, coordinates, text labels, and **arrow `startBinding`/`endBinding` IDs**! Plus built-in `exportToBlob` (PNG/WebP) and Mermaid-to-Excalidraw import. Custom `.excalidrawlib` preloads System Design icons. | Hand-drawn aesthetic (which candidates love for system design interviews; clean font selectable) | **Selected (Primary HLD Whiteboard)** — 100% free MIT license, industry-favorite system design UX, dual JSON graph + PNG vision export. |
| **tldraw (`tldraw`)** | Proprietary / Source-Available (SDK 4.0+) | Rich custom shapes and AI agent starter kits | Requires commercial license key or watermark in production since SDK v4 | Rejected for v1 due to license restrictions vs Excalidraw's MIT license. |
| **Mermaid.js (`mermaid`)** | MIT | Pure text DSL -> SVG; zero vision tokens needed; LLMs read/write Mermaid natively | Awkward for freeform spatial HLD sketching; **excellent** for LLD UML Class & Sequence diagrams | **Selected (Companion Tab for LLD UML & HLD Sequence Diagrams)**. |
| **React Flow (`@xyflow/react`)** | MIT | Typed node-edge graph | Rigid form-based nodes feel unnatural during fast HLD brainstorming | Optional future mode; Excalidraw arrow-binding parser already extracts typed node-edge topology. |

### 4.4 Speech-to-Text (STT) & VAD Research (2026 Landscape)
Because candidates do not have paid cloud API keys on Day 1, the voice stack is designed **Local-First (Zero API Cost)** with a pluggable **`SttProvider`** interface for future cloud APIs.

| Model / Engine | Where It Runs | Latency & Quality (2026) | License | Role in Interview Preparator |
|---|---|---|---|---|
| **Silero VAD v5 (`@ricky0123/vad-web` / ONNX)** | Browser WASM & Node ONNX | `<2ms` per frame; gold-standard speech/silence detection | MIT | **Selected for Turn-Taking & Barge-In** (paired with interview-specific thinking-pause hangover). |
| **Moonshine v2 Streaming (`moonshine-ai`)** | Local Python/ONNX/WASM | `<200ms` end-of-utterance latency; compute scales with audio length (no 30s Whisper padding); beats Whisper-large-v3 WER on English | MIT | **Recommended Local Streaming STT** for fast interactive turns on CPU / Apple Silicon. |
| **Whisper (`whisper.cpp` / `mlx-whisper` — `large-v3-turbo` or `base.en`)** | Local C++ HTTP server (`whisper-server`) or Apple Metal MLX | `~150–400ms` on Apple Silicon M-series; 99 languages; rock-solid technical vocabulary (especially with `initial_prompt` seeded with CS jargon: *"DFS, Dijkstra,empotency, Kafka, sharding, Big-O..."*) | MIT | **Recommended High-Accuracy Local STT** (especially strong on technical CS acronyms via prompt conditioning!). |
| **NVIDIA Parakeet TDT 0.6B v3 (`sherpa-onnx`)** | Local ONNX / GPU / Mac | `6.18%` English WER, ~6,000x realtime speed, ~0.7 GB quantized | CC-BY-4.0 | Optional ultra-fast local English STT adapter. |
| **Browser Web Speech API (`SpeechRecognition`)** | Built into Chrome/Safari/Edge | Zero install, 0 RAM | Browser-native | **Zero-Dependency Fallback** when local voice sidecar is not installed. |
| **Cloud STT (`Deepgram Nova-3`, `OpenAI gpt-4o-transcribe`, `Groq Whisper`)** | Cloud WS/REST | `<150ms` streaming | Commercial API Key | **Phase 3 Extensible Adapters**. |

### 4.5 Text-to-Speech (TTS) Research (2026 Landscape)
| Model / Engine | Where It Runs | Latency & Quality (2026) | License | Role in Interview Preparator |
|---|---|---|---|---|
| **Kokoro-82M (`kokoro-js` ONNX in Node.js or `Kokoro-FastAPI` / `mlx-audio`)** | Local Node.js (ONNX) or Python Sidecar | **82M params**, ~1066 Speech Arena Elo, **~6–10x faster than realtime** (~350–450ms time-to-first-audio on CPU/Metal), natural conversational voices (`af_heart`, `am_michael`, `bf_emma`) | **Apache-2.0** | **Selected Primary Local TTS** — Runs directly in Node via `kokoro-js` (zero Python required!) or accelerated via `Kokoro-FastAPI`/`mlx-audio`, streaming sentence-by-sentence. |
| **Piper TTS (`OHF-Voice/piper1-gpl`)** | Local C++ / ONNX binary | `<80ms` ultra-fast synthesis even on low-end CPUs | GPL / Permissive voices | Lightweight CPU fallback. |
| **Qwen3-TTS 0.6B / Ollama Phonon (0.40.11+)** | Local `llama.cpp` / Ollama (macOS) | High expressiveness & voice design | Apache-2.0 | Optional local high-expressiveness adapter. |
| **Browser `window.speechSynthesis`** | Built into OS/Browser | 0ms install, robotic prosody | Native | Zero-install fallback. |
| **Cloud TTS (`Cartesia Sonic-2`, `ElevenLabs Flash v2.5`, `OpenAI gpt-4o-mini-tts`)** | Cloud WS/HTTP | `75–150ms` TTFB, studio quality | Commercial API Key | **Phase 3 Extensible Adapters**. |

---

## 5. Architecture & Learnings Adapted from `claude-workbench`

### 5.1 Architectural Comparison: `claude-workbench` vs. `interview-preparator`
An inspection of `/Users/ashwini.jha/Documents/GitHub/claude-workbench` provides battle-tested patterns we directly adopt—and clear boundaries where `interview-preparator` diverges:

| Architectural Aspect | `claude-workbench` Implementation | `interview-preparator` Adaptation |
|---|---|---|
| **Monorepo Layout** | npm workspaces (`frontend`, `backend`, `shared`) + shared Express/WS port (`3001`) + Vite proxy (`5173`), hard-wired ports | **Adopt the layout** (`@ip/frontend`, `@ip/backend`, `@ip/shared`) + optional `docker-compose.yml` for Piston sandbox, but **ports come from a root `.env`** and default to the `5001`–`5005` range so both apps can run side by side (see §10.5). |
| **Remote VM / SSH / Git Worktrees** | `ssh2` tunnel pool, remote `tmux`, `worktreeManager.ts` | **Omitted completely** — All sessions are local; each interview gets an isolated local scratch directory `~/.interview-preparator/interviews/<id>/`. |
| **CLI Binary Discovery** | `resolveExecutable.ts` using `os.userInfo().shell -ic 'command -v ...'` (crucial because `cursor-agent` in `~/.local/bin` is absent from non-login Node `PATH`) | **Adopt directly** — Essential for reliably locating `claude` (`/opt/homebrew/bin/claude`) and `cursor-agent` / `agent` (`~/.local/bin/cursor-agent`). |
| **Conversation ID Pinning & Resumption** | `claude`: caller-invented UUID via `--session-id <uuid>`, verified in `~/.claude/projects/*/<uuid>.jsonl`, resumed via `--resume <uuid>`.<br>`cursor-agent`: CLI-minted UUID via `cursor-agent create-chat`, resumed via `--resume <chatId>`. | **Adopt directly** — Guarantees deterministic multi-turn interview continuity across server restarts or browser refreshes! |
| **Agent I/O Transport** | `node-pty` + `tmux` streaming raw ANSI TUI bytes to `xterm.js`; scraping footer text (`esc to interrupt`, `ctrl+c to stop`) for status | **Replace with Structured Headless NDJSON (`stream-json`)** — Spawn `claude -p ... --output-format stream-json` and `cursor-agent -p ... --output-format stream-json --stream-partial-output`. Parse clean JSON token deltas, tool events, and turn completion (`type: "result"`) directly into Chat + TTS! |
| **WebSocket Lifecycle** | `ManagedSocket` on frontend (generation counter, exponential backoff, `visibilitychange`/`online` wake recovery) + `30s` `ping`/`pong` heartbeat on `wsServer.ts` | **Adopt directly & extend** with multiplexed binary audio frames (`PCM16`) + typed JSON event frames. |

### 5.2 High-Level System Architecture

```mermaid
flowchart TB
    subgraph Browser["Frontend (React 19 + Vite + TypeScript)"]
        Setup["Round Configurator\n(DSA / LLD / HLD Blueprints)"]
        IDE["Monaco IDE / Multi-File Tree\n+ Test Console"]
        WB["Excalidraw Whiteboard\n+ Mermaid UML + BOE Notes"]
        Chat["Chat Stream + Phase Timer"]
        AudioIO["Web Audio API\nAudioWorklet (16kHz PCM16)\n+ Playback Scheduler + Barge-In"]
        WSClient["ManagedSocket\n(JSON Frames + Binary PCM)"]
    end

    subgraph Backend["Backend (Node.js + Express + ws)"]
        REST["REST API (/api/v1)\nInterviews, Configs, Reports, Code Run"]
        WSHub["Multiplexed WS Hub (/ws)\nHeartbeat + Turn Coordinator"]
        CtxEngine["Context Snapshot & Diff Engine\n(Code Diff + Test Output +\nExcalidraw Graph/PNG Serializer)"]
        VoicePipe["Voice Pipeline\nSilero VAD + Sentence Chunker\n+ Markdown Speech Sanitizer"]
        ProviderRouter["InterviewerAiProvider Registry"]
        Store["Persistence Layer\n(SQLite / Atomic JSON Store\n+ Snapshot Artifacts)"]
    end

    subgraph AIProviders["Pluggable AI Backends"]
        ClaudeCLI["Claude Code CLI\n(claude -p --input/output stream-json)"]
        CursorCLI["Cursor Agent CLI\n(cursor-agent -p --output stream-json)"]
        FutureAPI["Future SDK Providers\n(Anthropic / OpenAI / Gemini / Ollama)"]
    end

    subgraph Sidecars["Local Execution & Voice Engines"]
        Piston["Code Execution Sandbox\n(Piston Docker / Local Runner)"]
        STT["STT Provider\n(Moonshine / whisper.cpp / Cloud)"]
        TTS["TTS Provider\n(Kokoro-82M ONNX / Piper / Cloud)"]
    end

    IDE --> CtxEngine
    WB --> CtxEngine
    Chat <--> WSClient
    AudioIO <--> WSClient
    Setup --> REST
    IDE --> REST
    REST --> Piston
    WSClient <--> WSHub
    WSHub <--> CtxEngine
    WSHub <--> VoicePipe
    VoicePipe <--> STT
    VoicePipe <--> TTS
    CtxEngine --> ProviderRouter
    ProviderRouter --> ClaudeCLI
    ProviderRouter --> CursorCLI
    ProviderRouter -.-> FutureAPI
    WSHub --> Store
    REST --> Store
```

---

## 6. AI Interviewer Engine & Extensible Provider Abstraction

### 6.1 Unified `InterviewerAiProvider` Interface
All AI communication goes through a provider-agnostic TypeScript interface in `backend/src/ai/types.ts`:

```ts
export type AiProviderId =
  | 'claude-cli'
  | 'cursor-cli'
  | 'anthropic-api'   // Future
  | 'openai-api'      // Future
  | 'gemini-api'      // Future
  | 'ollama-local'    // Future

export interface TurnAttachment {
  kind: 'image'
  mimeType: 'image/png' | 'image/webp'
  base64Data: string
  /** Relative path written inside the session's scratch workspace for CLI agents that read files */
  workspaceFilePath: string
}

export interface StreamTurnParams {
  interviewId: string
  providerSessionId: string
  isFirstTurn: boolean
  systemPrompt: string
  assembledUserPrompt: string
  attachments?: TurnAttachment[]
  model?: string
  sessionWorkspaceDir: string
  signal: AbortSignal
}

export type AiStreamEvent =
  | { type: 'turn_start'; providerSessionId: string; model?: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'turn_complete'; fullText: string; usage?: { inputTokens?: number; outputTokens?: number; durationMs?: number } }
  | { type: 'error'; code: string; message: string; recoverable: boolean }

export interface InterviewerAiProvider {
  readonly id: AiProviderId
  checkAvailability(): Promise<{ available: boolean; version?: string; models?: string[]; reason?: string }>
  createProviderSession(sessionWorkspaceDir: string): Promise<string>
  streamTurn(params: StreamTurnParams): AsyncIterable<AiStreamEvent>
  disposeSession(interviewId: string): Promise<void>
}
```

### 6.2 `ClaudeCliProvider` Implementation Details (Verified Against Local CLI)
- **Session Pinning:** `createProviderSession()` generates a `randomUUID()` upfront.
- **Warm Bidirectional Streaming Worker (Preferred Mode):**
  Spawns one long-lived headless process per active interview in `sessionWorkspaceDir`:
  ```bash
  claude -p \
    --input-format stream-json \
    --output-format stream-json \
    --include-partial-messages \
    --verbose \
    --session-id <uuid> \      # (or --resume <uuid> if re-spawning after server restart)
    --permission-mode plan \   # Read-only safety! Cannot execute arbitrary bash or overwrite files
    --tools "Read" \           # Allows inspecting .context/whiteboard-latest.png if needed, zero Bash/Write
    --disable-slash-commands \
    --strict-mcp-config \      # No account MCP connectors: ~230k -> ~2.5k tokens/session, and no connector tools reachable
    --system-prompt "<Interviewer Persona + Round Config + Phase Rubric>" \
    [--model <sonnet|opus|haiku>]
  ```
  - **Zero Cold-Start Overhead:** `claude` stays warm with `stdin` open across turns (~1.5s Node startup paid once when interview starts, `0ms` spawn cost on turns 2..N!).
  - **Sending a Turn (NDJSON on `stdin`):**
    Writes a single newline-terminated JSON frame containing both the structured text prompt (candidate message + code/notes/topology diff) AND optional base64 image blocks (when the HLD whiteboard changed):
    ```json
    {
      "type": "user",
      "message": {
        "role": "user",
        "content": [
          { "type": "text", "text": "<assembledUserPrompt>" },
          {
            "type": "image",
            "source": { "type": "base64", "media_type": "image/png", "data": "<base64Png>" }
          }
        ]
      }
    }
    ```
  - **Parsing Output (`stdout` NDJSON):**
    - `type === 'stream_event'` with `event.type === 'content_block_delta'` and `event.delta.type === 'text_delta'` → yields `{ type: 'text_delta', delta: event.delta.text }` immediately to WebSocket chat and TTS sentence buffer!
    - `type === 'result'` → yields `{ type: 'turn_complete', fullText: evt.result, usage }` and marks turn finished.
  - **Barge-In / Interrupt:** Sends `SIGINT` (or closes & respawns with `--resume <uuid>`) when `AbortSignal` fires during candidate barge-in.

### 6.3 `CursorCliProvider` Implementation Details (Verified Against Local CLI)
- **Session Creation:** Runs `cursor-agent create-chat` (via login shell `resolveExecutable`) and extracts the 36-char UUID from `stdout`—matching `claude-workbench`'s proven `cursorAgentAdapter.ts` pattern.
- **System Prompt & Multimodal Whiteboard Handling:**
  - `cursor-agent` does not have a `--system-prompt` CLI flag or `stdin` base64 image block protocol. Instead:
    1. When creating `~/.interview-preparator/interviews/<id>/`, the backend writes `.cursor/rules/interviewer.mdc` (`alwaysApply: true`) containing the Interviewer System Prompt & Guardrails!
    2. When whiteboard visual snapshots exist, the backend writes `.context/whiteboard-latest.png` inside that directory and instructs the prompt: *"The candidate updated the whiteboard; inspect `.context/whiteboard-latest.png` if visual layout clarification is needed."*
- **Per-Turn Invocation:**
  ```bash
  cursor-agent -p "<assembledUserPrompt>" \
    --resume <chatId> \
    --workspace <sessionWorkspaceDir> \
    --trust \
    --mode ask \                    # Read-only mode: prevents shell execution or file mutation!
    --output-format stream-json \
    --stream-partial-output \
    [--model <model>]
  ```
- **Critical Deduplication Rule for `--stream-partial-output`:**
  Cursor CLI emits buffered duplicate `assistant` frames before tool calls (which carry `model_call_id`) and at end-of-turn (which omit `timestamp_ms`). The parser MUST follow the verified rule:
  - Emit `text_delta` **only** when `evt.type === 'assistant' && 'timestamp_ms' in evt && !('model_call_id' in evt)`.
  - Finalize turn on `evt.type === 'result'`.

### 6.4 Future API-Key & Local Model Extensibility
When API keys become available, adding `AnthropicApiProvider`, `OpenAiApiProvider`, `GeminiApiProvider`, or `OllamaProvider` (via Vercel AI SDK `streamText()` or native SDKs) simply implements `InterviewerAiProvider`:
- Conversation history (`messages[]`) is already stored canonically in our backend database per interview, so API-key providers can either hydrate full/windowed message history from our DB—even allowing a user to switch providers or run post-interview evaluation on a different model!
- Encrypted API key storage (`AES-256-GCM` or OS Keychain) will sit in `AppSettings` without altering any round, context, or voice module.

### 6.5 Interviewer Persona Guardrails & Anti-Spoiler System Prompting
Coding CLIs (`claude` and `cursor-agent`) are naturally trained to be helpful coding assistants that immediately write full solutions. Our system prompt architecture explicitly overrides this instinct:
1. **Strict Role Lock:** *"You are a calibrated software engineering interviewer conducting a live mock interview. NEVER write the complete solution code, NEVER dump a full architecture checklist upfront, and NEVER solve the problem for the candidate."*
2. **Concise Conversational Cadence:** Keep spoken/chat turns concise (2–5 sentences typical)—ask **one** focused probing question at a time rather than a wall of 8 bullet points, especially when Voice Mode is active.
3. **Workspace Awareness Without Echoing:** Reference specific line numbers, variable names, failing test outputs, or whiteboard components naturally (*"I see your `bookSpot` method checks availability on line 28 before acquiring a lock—what happens if two threads enter simultaneously?"*).
4. **Phase-Aware Pacing:** Backend injects `[Remaining Time: 14m / 45m | Recommended Phase: Deep-Dive & Bottlenecks]` metadata silently in each turn envelope so the interviewer manages time realistically.

---

## 7. Frontend-to-Backend Communication, Context Sync & Voice Pipeline

### 7.1 Evaluating How to Send Text & Voice to Backend

| Option | Mechanism | Pros | Cons | Verdict |
|---|---|---|---|---|
| **Option A: REST Multipart (`POST /turn` with WAV blob + JSON)** | Record full audio clip in browser, upload on stop, stream SSE response | Simple stateless HTTP | High latency (no streaming VAD/STT while speaking); awkward barge-in; SSE is half-duplex | Rejected for live voice; keep REST only for CRUD & manual Run Code. |
| **Option B: MediaRecorder (`audio/webm;codecs=opus`) over WS** | Browser emits 100ms WebM chunks over WS | Compressed bandwidth (~32 kbps) | Chunks 1..N lack WebM headers; requires spawning `ffmpeg` per connection on backend to transcode back to `16kHz PCM16` for VAD & STT | Secondary option for slow WAN networks only. |
| **Option C: Unified Multiplexed WebSocket (`/ws?interviewId=...`) with `AudioWorklet` PCM16 + JSON Frames** | JSON text frames for chat, workspace sync, and control; Binary frames (`1-byte channel prefix` + `Int16 PCM`) for mic & TTS audio | **Zero `ffmpeg` transcode overhead**; sub-20ms frame delivery into Silero VAD & streaming STT; single socket lifecycle (`ManagedSocket`); instant barge-in cancellation | ~32 KB/s upstream (`16kHz mono Int16`) & ~48 KB/s downstream (`24kHz mono Int16`) — trivial on localhost/broadband | **Selected Architecture**. |
| **Option D: Full WebRTC (`aiortc` / LiveKit)** | UDP media tracks + DataChannel | Best jitter recovery on lossy mobile cellular | Massive STUN/TURN/SFU complexity for a desktop coding/system-design prep tool | Overkill for v1; Option C gives <100ms transport latency with 10% of the complexity. |

### 7.2 Capturing Workspace Details on Every Text or Voice Turn

**Requirement:** *Every time a voice or text message is sent by the UI, the backend must capture the current round's workspace artifacts (e.g., DSA code + execution output; LLD multi-file project + UML + test output; HLD whiteboard + notes) and send them to the AI agent.*

#### Solving Both Text Turns and Hands-Free Voice Turns Cleanly
A subtle race condition occurs in **Hands-Free Voice Mode**: the candidate might type a line of code or draw an arrow on the whiteboard while speaking, and **backend VAD** (not a frontend button click!) decides when the spoken turn ended. We solve this with a **Two-Tier Workspace Synchronization Protocol**:

1. **Tier 1 — Continuous Debounced Background Sync (`workspace.sync`, 600ms debounce):**
   Whenever the candidate edits code, runs code, edits notes, or modifies Excalidraw elements, the frontend sends a lightweight `workspace.sync` JSON frame updating the backend's in-memory `LiveWorkspaceState` for that session.
2. **Tier 2 — Atomic Turn Flush (`chat.send` / `voice.ptt_stop` / `workspace.flush_request`):**
   - **When sending Text (`chat.send`) or releasing Push-to-Talk (`voice.ptt_stop`):** The frontend flushes any un-debounced editor/whiteboard state (plus a fresh rasterized whiteboard PNG if `whiteboardDirtySinceLastTurn === true`) right inside or immediately preceding the turn trigger frame.
   - **When Hands-Free VAD detects `speech_end` on Backend:** As soon as VAD triggers end-of-speech, the backend fires `{ type: 'workspace.request_flush', turnId }` to the client *in parallel* with final STT transcription (~150ms). The browser immediately replies with `{ type: 'workspace.flush_ack', turnId, patch, whiteboardPngBase64? }` (bounded by a `250ms` server timeout that gracefully falls back to Tier 1's cached state). Result: **zero added perceived latency** and **100% up-to-the-millisecond workspace accuracy**!

### 7.3 Per-Round Context Extraction & Token-Efficient Diffing

Sending unchanged 600-line multi-file codebases or raw 80KB Excalidraw scene arrays on every short conversational turn (*"Should I optimize for read latency?"*) wastes tokens and increases Time-To-First-Token (TTFT). The **`ContextAssembler`** computes a structured `<workspace_context>` block per turn:

#### 1. DSA Round Context Block
- **Active Language & Cursor Line**
- **Current Code** (line-numbered; if unchanged since last turn, sends `[Code unchanged since Turn #4 — 42 lines]` unless `isFirstTurn` or `< 120 lines`)
- **Unified Diff Since Last Turn** (exact lines added/modified by candidate since they last spoke!)
- **Latest Execution Artifact** (if candidate clicked *Run Code* or *Run Tests* since last turn, or if last output is still active):
  - Exit status / Verdict (`Compile Error`, `Runtime Error`, `Time Limit Exceeded`, `2/3 Sample Tests Passed`)
  - `stdout`, `stderr`, compiler diagnostics, execution time (`ms`) & memory (`KB`)

#### 2. LLD Round Context Block
- **Config Reminder Tag:** `[Expectation: skeleton_and_core | Concurrency: executable_stress_test]`
- **Project File Tree:** List of all files with line counts and `[MODIFIED THIS TURN]` / `[UNCHANGED]` markers.
- **Full Content of Modified/Active Files + Signatures of Unchanged Files** (full dump on first change, compact unified diffs + full active file on follow-ups; full files also synced to `<sessionWorkspaceDir>/src/...` on disk!).
- **UML / Mermaid Diagram** (if edited).
- **Build / Unit Test / Race Detector Output** (including thread sanitizer / contention test logs).

#### 3. HLD Round Context Block (Dual Semantic + Visual Representation!)
Raw Excalidraw JSON (`elements[]`) is noisy (stroke widths, roughness seeds, pixel points), yet vision-only PNGs can occasionally misread small text labels. We send **both**:
1. **Deterministic Semantic Graph Extractor (`extractExcalidrawTopology`):**
   Backend parses `elements[]` (filtering `!element.isDeleted`) to extract:
   - **Components (Nodes):** Shapes (`rectangle`, `diamond`, `ellipse`, `frame`) matched with bound `text` elements (`containerId`) → e.g., `[Node n1: "API Gateway" (rectangle)]`, `[Frame f1: "Order Processing Cluster" containing: Order Svc, Outbox DB]`.
   - **Connections (Edges):** `arrow` / `line` elements resolved via `startBinding.elementId` → `endBinding.elementId` + bound arrow label → e.g., `Client --"HTTPS REST"--> API Gateway`, `Order Svc --"Publish OrderCreated"--> Kafka`.
   - **Unbound Annotations:** Free-floating text sticky notes on canvas.
   - **Topology Delta Since Last Turn:** e.g., `+ Added Node "Redis Cluster"`, `+ Connected "API Gateway" -> "Redis Cluster"`.
2. **Downscaled Visual Snapshot (`whiteboard-latest.png`, max `1280px` width):**
   Attached **only when `whiteboardVersion !== lastSentWhiteboardVersion`** so the multimodal LLM sees spatial grouping, arrows without formal bindings, and freehand sketches.
3. **Design Notes / BOE / API / Schema Markdown Tabs:** Current content + diff since last turn.

---

### 7.4 End-to-End Voice Pipeline & Interview-Tuned Turn-Taking

```mermaid
sequenceDiagram
    participant C as Candidate (Browser)
    participant WS as Backend WS Hub
    participant VAD as Silero VAD + Hangover
    participant STT as Local STT (Moonshine/Whisper)
    participant AI as AI Provider (Claude/Cursor CLI)
    participant TTS as Local TTS (Kokoro-82M)

    C->>WS: Binary Frames (0x01 + 16kHz Int16 PCM, every 64ms)
    WS->>VAD: Process PCM frame
    VAD-->>WS: speech_start (if TTS playing >200ms -> trigger BARGE-IN!)
    Note over VAD: Candidate pauses 900ms to glance at code...<br/>Interview Hangover (1300ms) keeps turn OPEN!
    VAD-->>WS: speech_end confirmed (1300ms silence)
    par Parallel Flush & Transcription
        WS->>C: JSON { type: "workspace.request_flush", turnId }
        C->>WS: JSON { type: "workspace.flush_ack", patch, png? }
    and
        WS->>STT: Transcribe utterance buffer
        STT-->>WS: Final Transcript ("Let's shard orders by user_id...")
    end
    WS->>C: JSON { type: "voice.transcript_final", text }
    WS->>AI: streamTurn(transcript + workspaceContext)
    loop Token & Sentence Streaming
        AI-->>WS: text_delta
        WS->>C: JSON { type: "ai.text_delta", delta }
        Note over WS: SentenceChunker detects sentence boundary<br/>+ SpeechSanitizer strips markdown/code fences
        WS->>TTS: Synthesize sanitized sentence
        TTS-->>WS: 24kHz Int16 PCM chunks
        WS->>C: Binary Frames (0x02 + PCM audio)
    end
    AI-->>WS: turn_complete
    WS->>C: JSON { type: "ai.turn_complete" }
```

#### Critical Voice Engineering Details
1. **Interview Thinking-Pause Protection:**
   In technical interviews, candidates routinely pause 1–2 seconds mid-sentence while reading code or drawing boxes. Standard 300ms voice-assistant VAD causes frustrating premature interruptions.
   - **Configurable Silence Threshold:** `Fast (800ms)` | `Interview Balanced (1,350ms - Default)` | `Deep Thought (2,200ms)` | `Push-to-Talk Only (Manual)`.
   - **Incomplete-Clause Hold (`+650ms`):** If the fast transcript ends on a trailing conjunction/preposition (`"and"`, `"because"`, `"so"`, `"if"`, `"where"`, `"with"`), hold an extra 650ms before committing the turn.
2. **Echo Cancellation & Barge-In:**
   - Browser `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })`.
   - While AI TTS audio is actively playing in the browser (`clientPlaybackActive === true`), VAD requires higher confidence (`0.75` vs `0.5`) across `>200ms` of consecutive frames before firing `voice.barge_in`—preventing laptop speaker bleed from self-interrupting while keeping genuine human interruption crisp (`<100ms` stop).
3. **Speech Sanitizer (`sanitizeForTts`):**
   Strips Markdown formatting (`**`, `` ` ``, headings), converts `O(N log N)` → *"big O of N log N"*, `O(1)` → *"O of 1"*, and summarizes multi-line fenced code blocks as *"See the snippet in the chat window"* so TTS never reads curly braces aloud.

---

## 8. Data Model & API Specification

### 8.1 Persistence Strategy
- **Database:** **SQLite via `better-sqlite3` + Drizzle ORM** (zero external DB daemon to install, ACID transactions for concurrent turn/snapshot writes, single file at `~/.interview-preparator/data.db`) + blob/artifact folder `~/.interview-preparator/interviews/<id>/` for multi-file code, whiteboard PNG snapshots, and optional session audio recordings.
- **Core Entities:**
  - `interviews`: `id`, `roundType` (`dsa` | `lld` | `hld` | ...), `status` (`configuring` | `active` | `paused` | `evaluating` | `completed`), `configJson`, `aiProviderId`, `aiModel`, `providerSessionId`, `voiceConfigJson`, `startedAt`, `endedAt`, `durationSec`.
  - `turns`: `id`, `interviewId`, `turnIndex`, `role` (`interviewer` | `candidate` | `system`), `inputMode` (`text` | `voice`), `contentText`, `workspaceSnapshotId`, `latencyMetricsJson` (`sttMs`, `ttftMs`, `ttsFirstByteMs`, `totalMs`), `createdAt`.
  - `workspace_snapshots`: `id`, `interviewId`, `turnId`, `filesJson`, `executionResultJson`, `whiteboardSceneJson`, `whiteboardTopologyText`, `whiteboardImagePath`, `notesJson`, `createdAt`.
  - `evaluations`: `id`, `interviewId`, `overallHireSignal` (`strong_no_hire` | `no_hire` | `lean_no_hire` | `lean_hire` | `hire` | `strong_hire`), `overallScore` (`0–100`), `dimensionsJson`, `strengthsJson`, `improvementsJson`, `keyMomentsJson`, `referenceSolutionMarkdown`, `createdAt`.
  - `problem_bank`: `id`, `roundType`, `slug`, `title`, `difficulty`, `topicsJson`, `promptMarkdown`, `starterTemplatesJson`, `testCasesJson`, `interviewerGuideMarkdown` (hidden hints, expected edge cases, optimal complexity, twist ideas—fed ONLY to the AI Interviewer system prompt!).

### 8.2 REST API Endpoints (`/api/v1`)
| Method & Path | Description |
|---|---|
| `GET /api/v1/health/capabilities` | Checks availability/versions of `claude` CLI, `cursor-agent` CLI, Piston/Docker code runner, and local STT/TTS engines |
| `GET /api/v1/rounds/blueprints` | Returns registered `RoundBlueprint` schemas & defaults for dynamic UI rendering |
| `GET /api/v1/problems?roundType=...` | Lists/filters curated problem bank (or `"surprise_me"` random pick) |
| `POST /api/v1/interviews` | Creates interview session, initializes scratch dir, pins CLI `providerSessionId`, returns `Interview` |
| `GET /api/v1/interviews` / `GET /api/v1/interviews/:id` | Lists history or fetches full session + turns + latest workspace state + evaluation |
| `POST /api/v1/interviews/:id/execute` | Compiles & runs single/multi-file code (+ optional sample/concurrency test suite) in sandbox; persists latest execution output in `LiveWorkspaceState` |
| `POST /api/v1/interviews/:id/end` | Ends active interview and triggers structured `Evaluation` report generation |
| `GET /api/v1/settings` / `PATCH /api/v1/settings` | Manages binary paths, default AI provider/model, voice provider/voice ID, and future API keys |

### 8.3 Multiplexed WebSocket Protocol (`ws://<host>:<IP_BACKEND_PORT>/ws?interviewId=<id>`, default port `5001`; browsers connect same-origin via the dev proxy)

#### Binary Frames
- `Byte 0 === 0x01` (Client → Server): Raw `16kHz`, 16-bit signed little-endian mono PCM microphone audio (`1024` samples = `2048` bytes + 1 header byte = `64ms` per frame).
- `Byte 0 === 0x02` (Server → Client): Raw `24kHz`, 16-bit signed little-endian mono PCM synthesized TTS audio (`4-byte uint32 utteranceSeq` + PCM bytes so stale audio frames from an interrupted turn are dropped cleanly).

#### JSON Control Frames (`Shared WsEvent` Union)
- **Client → Server:**
  - `chat.send`: `{ type: 'chat.send', clientTurnId: string, text: string, workspaceFlush?: WorkspacePatch }`
  - `workspace.sync`: `{ type: 'workspace.sync', patch: WorkspacePatch }`
  - `workspace.flush_ack`: `{ type: 'workspace.flush_ack', turnId: string, patch: WorkspacePatch, whiteboardPngBase64?: string }`
  - `voice.config`: `{ type: 'voice.config', enabled: boolean, mode: 'ptt' | 'vad', vadSilenceMs: number, ttsEnabled: boolean, voiceId: string, speed: number }`
  - `voice.ptt_start` / `voice.ptt_stop`: `{ type: 'voice.ptt_stop', workspaceFlush?: WorkspacePatch }`
  - `voice.barge_in`: `{ type: 'voice.barge_in' }` (also usable as a "Stop Speaking / Interrupt" UI button)
  - `playback.state`: `{ type: 'playback.state', active: boolean }` (informs server echo-guard)
- **Server → Client:**
  - `session.ready`: `{ type: 'session.ready', interview: Interview, capabilities: RuntimeCapabilities }`
  - `workspace.request_flush`: `{ type: 'workspace.request_flush', turnId: string, includeWhiteboardImage: boolean }`
  - `voice.vad_state`: `{ type: 'voice.vad_state', state: 'silence' | 'speaking' | 'thinking_hold' }`
  - `voice.transcript_partial` / `voice.transcript_final`: `{ type: 'voice.transcript_final', turnId: string, text: string }`
  - `ai.turn_start` / `ai.text_delta` / `ai.turn_complete` / `ai.turn_aborted`
  - `phase.reminder`: `{ type: 'phase.reminder', currentPhase: string, elapsedSec: number, remainingSec: number }`
  - `error`: `{ type: 'error', code: string, message: string, recoverable: boolean }`

---

## 9. Post-Interview Evaluation & Replay

When an interview concludes (`POST /api/v1/interviews/:id/end`), the backend invokes the AI Provider with `--json-schema` (supported natively by `claude -p --json-schema <schema>` and structured prompt parsing for `cursor-agent` / API providers) using the full transcript + key workspace snapshots to produce a deterministic **`InterviewScorecard`**:

1. **Overall Hire Recommendation:** `Strong No Hire` → `Strong Hire` calibrated to configured `targetLevel`.
2. **Round-Specific Dimension Scores (`1–5` with evidence quotes & line/component citations):**
   - *DSA:* Problem Clarification, Algorithmic Optimality, Coding Fluency & Bug-Freeness, Dry-Run & Verification, Communication.
   - *LLD:* Requirement Gathering, Domain Modeling & SOLID, Extensibility & Design Patterns, Concurrency & Thread Safety (if enabled), Code Modularity & Testability.
   - *HLD:* Scope & Back-of-the-Envelope Math, API & Data Modeling, High-Level Architecture Completeness, Scalability & Bottleneck Deep-Dives, Trade-off Articulation.
3. **Timeline Replay:** Scrubber allowing the candidate to click any turn in the chat transcript and view the exact code / test output / Excalidraw diagram state at that moment.
4. **Actionable Improvement Plan & Reference Solution:** Concrete rewrite suggestions on the candidate's actual code/diagram rather than generic textbook boilerplate.

---

## 10. Security, Safety & Non-Functional Requirements

1. **Strict Read-Only AI Agent Execution:**
   - Candidate code or pasted problem prompts must NEVER trick `claude` or `cursor-agent` into running destructive host shell commands (prompt injection defense).
   - `claude` is invoked with `--permission-mode plan --tools "Read"` (no `Bash`, no `Write`, no `Edit`) scoped strictly to `<sessionWorkspaceDir>`.
   - `cursor-agent` is invoked with `--mode ask` (read-only Q&A mode, verified in `claude-workbench/backend/src/sessions/contextSummary.ts` to lock down shell/write tools).
2. **Untrusted Candidate Code Sandboxing:**
   - Candidate code execution (Run Code / Concurrency Stress Tests) runs inside **Piston's `isolate` Docker container** with outgoing network disabled (`network: none`), CPU time limits (`3s` DSA, `10s` LLD concurrency stress), memory caps (`256MB–512MB`), PID caps (`max_processes: 128` to prevent fork bombs while permitting thread pools), and stdout truncation (`64KB`).
3. **Performance & Latency Targets:**
   - **Text Turn -> First AI Token (`TTFT`):** `< 1.5s` on warm `claude` stream-json session; `< 2.5s` on `cursor-agent --resume`.
   - **Voice End-of-Speech -> First Spoken Audio:** `< 2.2s` end-to-end (`~200ms` local STT + `~1.4s` LLM first sentence + `~400ms` local Kokoro-82M TTS).
   - **Barge-In Audio Cutoff:** `< 100ms` client-side Web Audio buffer flush + backend `AbortController.abort()`.
4. **Process & Socket Hygiene:**
   - `30s` WebSocket `ping`/`pong` heartbeats + idle interview reaper (`30m` inactivity) cleanly close open `claude` child processes to prevent zombie processes or file-descriptor leaks.
   - NDJSON stdout line parser configured with `16 MiB` max line buffer (avoiding Node stream truncation on large `result` payloads).
5. **Configurable Ports & Side-by-Side Operation with `claude-workbench`:**
   - **Requirement:** `claude-workbench` (backend `3001`, Vite `5173`) may run concurrently, so no port may be hard-coded in code, Vite config, Docker Compose, or docs. Every port lives in a single root **`.env`** file (template committed as `.env.example`), editable before the servers start.
   - **Defaults (5000 series):**

     | Variable | Default | Service |
     |---|---|---|
     | `IP_BACKEND_PORT` | `5001` | Express REST + multiplexed WebSocket |
     | `IP_FRONTEND_PORT` | `5002` | Vite dev server (browser entry point) |
     | `IP_PISTON_PORT` | `5003` | Piston code-execution sandbox (Docker host port) |
     | `IP_STT_PORT` | `5004` | Optional local STT sidecar |
     | `IP_TTS_PORT` | `5005` | Optional local TTS sidecar |

   - **Why `5001`, not `5000`:** macOS's AirPlay Receiver binds port `5000` by default on Monterey and later, so `5000` is avoided.
   - **Acceptance criteria:**
     1. Changing any `IP_*_PORT` in `.env` (or overriding it inline in the shell) and restarting is sufficient — no source edits.
     2. A port collision, or two services configured with the same port, aborts startup with a message naming the env variable. Vite uses `strictPort` so it never silently moves to another port.
     3. Frontend code contains no port numbers; CORS/WebSocket origin allow-lists and the Piston/STT/TTS URLs are derived from the same variables.
     4. Servers bind to loopback (`127.0.0.1`) by default; exposing them beyond localhost is an explicit opt-in via `IP_BIND_HOST`.
     5. Data directories (`~/.interview-preparator`, overridable via `IP_DATA_DIR`) never overlap with `claude-workbench`'s `~/.claude-workbench`.

---

## 11. Phased Implementation Roadmap

### Phase 1: Foundation, CLI AI Engine & DSA Round (MVP)
- Scaffold npm workspace monorepo (`frontend`, `backend`, `shared`), root `.env.example` + Zod-validated port/config loader (`5001`–`5005` defaults, `strictPort`, collision checks), SQLite + Drizzle schema, `ManagedSocket` + WS Hub.
- Implement `ClaudeCliProvider` (warm `stream-json` worker + `--resume`) and `CursorCliProvider` (`create-chat` + `--resume --mode ask --output-format stream-json --stream-partial-output`) + `CapabilitiesHealthCheck`.
- Build `RoundBlueprint` registry + **DSA Round** UI (Monaco Editor, Problem Bank of 30 core problems with hidden interviewer guides, Piston Docker `docker-compose.yml` + `LocalDevRunner` fallback).
- Implement `ContextAssembler` bundling DSA code + diff + execution stdout/stderr on every chat turn + Post-Interview Scorecard.

### Phase 2: LLD & HLD Rounds + Multimodal Whiteboard Sync
- Build **LLD Round**: Multi-file Monaco tree, `codeExpectation` modes (`full_runnable`, `skeleton_and_core`, `interfaces_and_pseudocode`), Mermaid UML split tab, multi-file Piston runner + concurrency stress-test templates (Java/Go/Python/C++), and mid-round requirement twist injection.
- Build **HLD Round**: Embedded `@excalidraw/excalidraw` with custom System Design shape library, BOE/API/Schema Markdown pad, `extractExcalidrawTopology()` semantic graph serializer + conditional PNG snapshot pipeline (base64 block for `claude`, `.context/whiteboard-latest.png` for `cursor-agent`).
- Add Turn-by-Turn Workspace Snapshot Timeline Replay on Scorecard page.

### Phase 3: Bi-Directional Voice Pipeline (Zero-Key Local STT & TTS)
- Frontend `AudioWorklet` (`16kHz PCM16`) + scheduled Web Audio TTS playback + Push-to-Talk (`Ctrl+Space` / Mic button) + Barge-In controller.
- Backend Voice Pipeline: Silero VAD v5 with interview thinking-pause hangover (`1350ms` + incomplete-clause hold), `SentenceChunker`, `SpeechSanitizer`.
- Integrate local **`Kokoro-82M`** (`kokoro-js` ONNX in Node) for TTS and **`Moonshine v2` / `whisper.cpp`** sidecar for STT (with Web Speech API zero-install fallback).

### Phase 4: Extensible Rounds (HR & Hiring Manager) & Cloud API Providers
- Add **HR / Behavioral** and **Hiring Manager** `RoundBlueprint`s with PDF/Markdown Resume & JD parser, STAR probing rubrics, and past-project architecture whiteboard mode.
- Implement API-key providers (`AnthropicApiProvider`, `OpenAiApiProvider`, `GeminiApiProvider`, `OllamaLocalProvider`) and cloud voice adapters (`Deepgram`, `Cartesia`, `ElevenLabs`) via Settings UI.

---

## 12. Open Questions & Future Considerations
1. **Curated Problem Authoring vs. Live AI Problem Generation:** Shipping 40–60 curated DSA/LLD/HLD problems with hidden interviewer guides guarantees zero hallucinated test cases, while an *"AI Custom Problem Generator"* mode can synthesize infinite variations on demand. Supporting both (`curated_bank` default + `ai_generated` toggle) gives the best of both worlds.
2. **Collaborative Pair-Editing Mode (Optional Coaching Feature):** In v1, the AI Interviewer is strictly read-only (`plan`/`ask` mode). In a future *"Guided Coaching Mode"*, the AI could highlight editor line ranges or place pointer annotations on the Excalidraw canvas via typed WebSocket UI actions without needing shell write access.
