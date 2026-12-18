# interview-preparator — Implementation Plan

Companion docs: [`PRD.md`](./PRD.md) (what and why) · [`DESIGN.md`](./DESIGN.md) (how). Section references like `DESIGN §6.2` point into those files.

## Ground rules for anyone (human or AI agent) continuing this work

1. **Tick the checkbox in this file the moment a task is done**, and add a one-line note under it if you deviated from the plan. This file is the single source of truth for progress.
2. **Work phases in order.** Each phase ends with a **Gate** — a concrete, runnable check. Do not start the next phase until the gate passes.
3. **Read the referenced `DESIGN §` before writing code** for a task. If the design turns out to be wrong, fix `DESIGN.md` in the same change.
4. **No hard-coded ports, hosts, or paths.** Everything comes from `backend/config/default.ts`, which reads the root `.env` (`DESIGN §2.3`). Frontend code contains no port numbers.
5. **AI subprocesses are read-only.** `claude` runs with `--permission-mode plan --tools "Read"`, `cursor-agent` with `--mode ask`. Never loosen this to make a feature easier (`DESIGN §1`, `PRD §10`).
6. **Candidate code is untrusted.** It only ever runs inside the sandbox runner, never in the backend process.
7. **Tests ship with the code**, not after. Use recorded NDJSON/audio fixtures; no `sleep`-based tests.
8. **Never build features against a live CLI/API in tests.** Everything has a deterministic mock (`MockAiProvider`, `FakeCodeRunner`, `FakeStt`, `FakeTts`).

Legend: `[x]` done · `[ ]` todo · **Deps** = must be finished first · **Gate** = phase exit check.

---

## Phase 0 — Docs & repo bootstrap
**Goal:** documents exist; an empty monorepo installs and both servers start on the `.env` ports.

- [x] `P0.1` Write `PRD.md`
- [x] `P0.2` Write `DESIGN.md`
- [x] `P0.3` Add `.env.example` (ports `5001`–`5005`, `IP_` prefix) and `.gitignore`
- [x] `P0.4` Root `package.json` as npm workspace (`shared`, `backend`, `frontend`); `tsconfig.base.json` with `@ip/shared` path alias; Node `>=22` in `engines` (Node 20 is excluded by the `better-sqlite3` spike, see Decision 3)
  - Note: zod pinned to `^4.6.7` (3.x had an open high-severity advisory). `npm audit`: 0 findings.
- [x] `P0.5` `shared/` package: `package.json`, `tsconfig.json`, empty `src/index.ts`; dependency on `zod` only
- [x] `P0.6` `backend/` package: `express`, `ws`, `better-sqlite3`, `drizzle-orm`, `dotenv`, `zod`, `pino`; dev: `typescript`, `tsx`, `vitest`, `@types/*`; scripts `dev` (`tsx watch`), `build`, `test`
  - Note: `better-sqlite3@^13.2` loads on Node 26; WAL mode is verified in Phase 1 with a file DB.
- [x] `P0.7` `frontend/` package: `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `zustand`, `react-resizable-panels`, `@tanstack/react-query`; dev: `typescript`, `vitest`, `@testing-library/react`
  - Note: also installed `jsdom` and `@testing-library/react` (dev), and `vitest@^4` (audit fix over vitest 2).
- [x] `P0.8` Root scripts: `npm run dev` (both servers), `npm run build`, `npm test`, `npm run typecheck`, `npm run lint` (ESLint + Prettier)
  - Note: `npm run build` is typecheck only for now; bundling for the backend is deferred to Phase 12 (`P12.x`).
- [x] `P0.9` `backend/config/default.ts`: Zod-validated config loaded from the **repo-root** `.env` via absolute path; derived values (`allowedOrigins`, `pistonUrl`, `sttUrl`, `ttsUrl`); duplicate-port check (`DESIGN §2.3`)
  - Note: `vite.config.ts` imports the same loader (`backend/config/default.ts`), so ports exist in one place.
- [x] `P0.10` `backend/src/server.ts`: bare Express app + `GET /api/v1/health`; `listen(config.backendPort, config.bindHost)`; `EADDRINUSE` handler names the env var; graceful `SIGINT`/`SIGTERM`
- [x] `P0.11` `frontend/vite.config.ts`: `loadEnv` from repo root, `server.port = IP_FRONTEND_PORT`, **`strictPort: true`**, proxy `/api` and `/ws` (`ws: true`) to the backend port
- [x] `P0.12` `frontend` `App.tsx` that calls `/api/v1/health` through the proxy and shows the result
- [x] `P0.13` Unit tests for the config loader: defaults, overrides, shell-env-beats-`.env`, duplicate ports rejected, out-of-range port rejected
- [ ] `P0.14` CI workflow (typecheck, lint, test) — optional, only if a remote exists
  - Deferred: no git remote exists yet, so there is no CI to add.

**Gate:** `cp .env.example .env && npm install && npm run dev` serves the UI on `:5002`, the health call succeeds via the proxy; changing `IP_BACKEND_PORT` in `.env` and restarting moves it with **no source edit**; starting while `claude-workbench` runs causes no conflict; occupying a port produces the named-variable error.

---

## Phase 1 — Shared contracts & persistence
**Deps:** Phase 0. **Goal:** typed contracts shared by both sides; SQLite initialised with migrations.

- [x] `P1.1` `shared/src/rounds.ts`: `RoundType`, Zod schemas + inferred types for `DsaRoundConfig`, `LldRoundConfig`, `HldRoundConfig` with the defaults from `PRD §3`
- [x] `P1.2` `shared/src/workspace.ts`: `VirtualFile`, `WorkspaceState`, `WorkspacePatch`, `ExecutionResult`; path validation schema (relative POSIX, no `..`, max 30 files, max 256 KB each) (`DESIGN §11`)
  - Note: also exports `MAX_*` limits, `emptyWorkspaceState()`, and rejects `__proto__`/`constructor` path segments and non-ASCII paths. File size is counted in UTF-8 bytes. The 30-file cap on the *merged* state is enforced when the patch is applied (Phase 4).
- [x] `P1.3` `shared/src/wsProtocol.ts`: `WsClientMessage` / `WsServerMessage` unions, binary frame constants (`0x01` mic, `0x02` TTS) and header encode/decode helpers (`DESIGN §4.1`)
  - Note: client messages are Zod schemas validated by `parseClientMessage` (never throws); server messages are plain types. `decodeBinaryFrame` returns `null` on malformed input. PCM payloads are returned as `Uint8Array` views because offsets 1 and 7 are not 2-byte aligned; use `pcmBytesToInt16` to copy.
- [x] `P1.4` `shared/src/apiTypes.ts`: DTOs, `DataEnvelope<T>`, `ErrorEnvelope`, `ErrorCode` enum
  - Note: also holds `VoiceSessionConfigSchema`, `CreateInterviewRequestSchema` (per-round discriminated union with defaults), `InterviewDto`, `TurnDto`, `ProblemDto` (no interviewer guide or hidden tests).
- [x] `P1.5` `shared/src/scorecard.ts`: `InterviewScorecard` Zod schema (also exported as JSON Schema for `--json-schema`)
  - Note: `interviewScorecardJsonSchema()` returns the JSON Schema without `$schema`. The DB column `timeline_moments_json` holds the scorecard's `timeline`.
- [x] `P1.6` Unit tests: binary header round-trips (incl. `utteranceSeq`, `sampleHz` endianness), path schema rejects traversal/null bytes/absolute paths
- [x] `P1.7` `backend/src/db/client.ts`: WAL pragmas, `foreign_keys=ON`, `busy_timeout`; data dir from `IP_DATA_DIR`
- [x] `P1.8` `backend/src/db/schema.ts` (Drizzle) for all tables in `DESIGN §3.1` + first migration; run migrations on boot
  - Deviation: migrations are hand-written SQL in `backend/migrations/` applied by a small runner in `db/client.ts` (tracked in `_migrations` with a checksum; editing an applied file is an error). `drizzle-kit` was rejected because it pulls a vulnerable `esbuild` into `npm audit`. `schema.ts` stays hand-written, and `test/db/schema.test.ts` fails if it drifts from the migrated database.
- [x] `P1.9` Repositories: `interviewRepo`, `turnRepo`, `snapshotRepo`, `executionRepo`, `evaluationRepo`, `problemRepo`, `settingsRepo`
  - Note: `db/mappers.ts` converts rows to DTOs and is the only place that drops `providerSessionId`, `assembledPromptDebug` and the interviewer guide. Turn indexes and snapshot revisions are assigned inside the insert transaction.
- [x] `P1.10` Repository tests on an in-memory/temp SQLite: CRUD, `UNIQUE(interview_id, turn_index)` and `(interview_id, revision)`, cascade delete

**Gate:** `npm test -w shared -w backend` green; the app boots, creates `~/.interview-preparator/data.db` (or `IP_DATA_DIR`), and re-boot is idempotent.

---

## Phase 2 — Backend skeleton: REST, WebSocket hub, capabilities
**Deps:** Phase 1. **Goal:** a client can create an interview and hold a WebSocket to it; nothing AI yet.

- [x] `P2.1` Middleware: `zodValidator`, `errorHandler` (maps to `ErrorEnvelope`), `requestLogger` (pino, redacting)
  - Note: request ids (`X-Request-Id`) are returned in every error body. Bodies are never logged. Logger redacts credentials and base64 payloads by path (`logger.ts`). Malformed JSON → 400 `VALIDATION_ERROR`; body over 256 KB → 413. Unknown `/api` paths return the JSON envelope.
- [x] `P2.2` `backend/src/ai/resolveExecutable.ts` — login-shell PATH resolver (`os.userInfo().shell -ic 'command -v …'`), honouring `IP_CLAUDE_BIN` / `IP_CURSOR_AGENT_BIN` (`DESIGN §6.2`)
  - Note: a bare name is looked up through the login shell (`$SHELL -ic 'command -v "$1"'`, name passed as an argument), then `PATH`. Paths containing `/` are used directly (`~` expanded). Only successful lookups are cached, so a CLI installed while the server runs is found on the next probe.
- [x] `P2.3` `GET /api/v1/health/capabilities`: version/auth probe for `claude` and `cursor-agent`, sandbox reachability, STT/TTS availability, effective ports/URLs (no secrets)
  - Note: cached for 30 s with an in-flight de-duplication; `?refresh=true` bypasses the cache. Auth is read from `claude auth status --json` and `cursor-agent status --format json`; an unreadable answer is reported as `authenticated: null`, not as signed out. STT and TTS report `reachable: false` until their sidecars exist (Phases 10). Verified live: `claude` 2.1.119 and `cursor-agent` 2026.12.15 are found and signed in.
- [x] `P2.4` Routes: `GET /rounds/blueprints`, `GET/POST /interviews`, `GET /interviews/:id`, `GET/PATCH /settings`
  - Deviation: `GET /interviews/:id` returns `{ interview, turns }` only; the workspace state and evaluation join it in Phases 4 and 7. `PATCH /settings` stores only the default provider, model and voice. Binary paths stay in `.env`, and API keys are not accepted. `DELETE /interviews/:id` was added for the cleanup in P2.7. Interview creation rejects unknown providers and problems that belong to another round.
- [x] `P2.5` `wsHub.ts`: `ws` server on `/ws`, `interviewId` + `lastTurnIndex` params, **Origin check against `config.allowedOrigins`**, 30 s ping/pong heartbeat, separate handling of binary vs JSON frames, typed message dispatch
  - Note: the upgrade is refused with 403 unless both the Origin (exact match) and the Host are allowed. A missing Origin is refused too, because browsers always send one. The Host check is an addition to the design and blocks DNS rebinding. Heartbeat is 30 s. Audio frames and any message without a handler get an `UNSUPPORTED_MESSAGE` error until their phase lands.
- [x] `P2.6` `session.state` on connect (interview, missed turns, active stream buffer, server revision)
  - Note: `session.state` carries the DTO, the turns after `lastTurnIndex` (default `-1` = all), and the latest snapshot revision. `activeStreamBuffer` is left for Phase 4.
- [x] `P2.7` Interview scratch directory creation (`interviews/<id>/{.context,workspace}`) with safe-path helpers; cleanup on delete
  - Note: layout is `interviews/<id>/{.cursor/rules, .context, workspace}`, created with mode `0700`. The id must match a UUID pattern before any path is built, and workspace paths go through `WorkspacePathSchema` plus a containment check. The row is deleted only after the directory is removed, so a failed removal can be retried.
- [x] `P2.8` Tests: Origin rejection (403), heartbeat terminates dead sockets, malformed frame ignored, reconnect receives missed turns
  - Note: a malformed frame gets a `VALIDATION_ERROR` frame and the connection stays open. Heartbeat is tested with a client that ignores pings. The reconnect test checks that only later turns are returned.

**Gate:** `wscat`/test client connects with a valid Origin and gets `session.state`; a foreign Origin is refused; capabilities endpoint reports the real `claude`/`cursor-agent` on this machine.

---

## Phase 3 — AI provider subsystem
**Deps:** Phase 2. **Goal:** stream tokens from Claude CLI and Cursor Agent CLI behind one interface, plus a deterministic mock.

- [x] `P3.1` `ai/types.ts`: `InterviewerAiProvider`, `AiStreamEvent`, `StreamTurnParams`, `TurnAttachment` (`DESIGN §6`)
  - Note: `streamTurn` yields `text_delta`, `thinking_delta`, `turn_complete` or `error`. An abort ends the stream with no terminal event. `StreamTurnParams` carries `systemPrompt` so a server restart can respawn Claude without in-memory state. `workspaceDir` is the interview session root (holding `.cursor/` and `.context/`), not the candidate `workspace/`.
- [x] `P3.2` `ai/ndjsonStream.ts`: `NdjsonLineReader` using `StringDecoder`, 16 MiB line cap, tolerant of non-JSON lines
  - Note: the cap counts UTF-8 bytes. Once a line is too long, the reader stops and reports `error`.
- [x] `P3.3` Capture **real fixtures** from the installed CLIs into `backend/src/ai/__fixtures__/` (claude partial stream, cursor partial stream with duplicate flushes, mid-stream crash, split UTF-8 boundary)
  - Note: captured 2026-12-17 with claude 2.1.119 and cursor-agent 2026.12.15, then scrubbed (session IDs replaced, home path replaced). Files: `claude-text-turn`, `claude-partial-abort` (killed after 5 deltas), `claude-no-conversation.stderr.txt`, `cursor-text-turn`, `cursor-tool-turn`, `cursor-flush-turn` (contains the pre-tool flush), `cursor-partial-abort`. The split-UTF-8 case is produced by the test, which feeds the real text-turn fixture one byte at a time.
  - Finding: Claude emits `thinking_delta` before the text, so only `text_delta` is reply text. Cursor's pre-tool flush carries `model_call_id` and `timestamp_ms`. Its end-of-turn message has no timestamp.
  - Finding: a turn that did not complete had no `result` line. The reader treats the close event as the end, not the stdout `end`.
- [x] `P3.4` `ai/registry.ts` (`AiProviderRegistry`) + `MockAiProvider` (scripted deltas, controllable latency, abort support)
  - Note: latency is a `gate` promise the test resolves, not a timer, so mock turns are deterministic.
- [x] `P3.5` `claudeCliProvider.ts`: warm `stream-json` worker per interview, `--session-id` vs `--resume` (transcript existence check), read-only flags, image content blocks, per-turn result handling
  - Note: `--tools Read` and `--permission-mode plan` for turns. The UUID is validated before it reaches argv or a path. Model names are validated so a value cannot be read as a flag.
- [x] `P3.6` Claude worker lifecycle: idle reaper (15 min, close stdin), respawn with `--resume`, abort = kill + respawn next turn, no zombie children on server shutdown
  - Done: idle reaper, respawn with `--resume`, abort kill, and `closeAll()`. Verified: a server hard-killed with SIGKILL during a live session leaves no warm `claude` process, because the stdin pipe closes and the worker exits.
  - Closed in Phase 4: `backend.close()` runs `orchestrator.closeAll()` (ends turns, then `providers.closeAll()`) before the server closes. Tested: both mock providers see `closeAll()` once.
- [x] `P3.7` `cursorCliProvider.ts`: `create-chat` UUID extraction, `.cursor/rules/interviewer.mdc` writer, per-turn `spawn` (argv array, no shell), `--mode ask --output-format stream-json --stream-partial-output`
  - Deviation: the prompt goes over stdin (`cursor-agent -p` reads it when no positional prompt is given), not in argv. A candidate's workspace can exceed the macOS argv limit, and a prompt with code in it would not fit.
- [x] `P3.8` Cursor delta deduplicator (`timestamp_ms` present **and** `model_call_id` absent) with tests against the fixtures
  - Note: confirmed on `cursor-flush-turn`: the pre-tool flush has both fields and repeats text already streamed. The rule skips it, and the test checks the reply streams once.
- [x] `P3.9` Process-group kill (`SIGTERM` → `SIGKILL` after 1.5 s) shared by both providers
  - Note: children start with `detached: true`, so each has its own group, and `killpg` reaches helpers. Tested with real `sh` processes: a background helper dies with its leader, and a SIGTERM-ignoring leader gets SIGKILL.
- [x] `P3.10` `generateStructuredJson()` on both providers (Claude `--json-schema`; Cursor prompt + validated parse with one retry)
  - Deviation: Claude uses `--disallowed-tools` (Bash, Edit, Write, NotebookEdit, WebFetch, WebSearch, Task) instead of `--tools ""`. With `--tools ""` or `--tools Read` the structured call never returns (checked live, timed out at 75 s). `--session-id` is used when no transcript exists, since `--resume` fails on a fresh UUID with "No conversation found". Both paths were checked live (see gate notes).
- [x] `P3.11` Unit tests via fixtures through a `PassThrough` fake child process: exact delta sequences, crash mid-turn → recoverable error, abort leaves no children
  - Note: `FakeChild` replays fixture lines when the provider writes to stdin, so no timers are involved. Every test provider gets `fakeKillGroup`, which throws for unknown pids. The default would signal a real group with a fake pid.
- [x] `P3.12` Opt-in live smoke tests (`IP_LIVE_AI_TESTS=1`) that send "say OK" to each installed CLI and assert streaming works
  - Note: run once on this machine, both pass (about 24 s total).

**Phase 3 gate status: PASSED** (2026-12-16). Checked on the final code:
- Streaming from both real CLIs (scratch script `/tmp/ip-p3/gate.mts stream`, not in repo): Claude 4 text deltas, Cursor 22 text deltas. Each ends with `turn_complete` whose `fullText` matches the reply.
- Abort (`gate.mts abort`): no `claude -p stream-json` process after abort, and no `cursor-agent` process after abort plus dispose.
- Offline tests: 208 passed, 2 skipped (live). Live smoke (`IP_LIVE_AI_TESTS=1`): 2 passed.
- Cursor daemon policy (decided by the user: `cleanup_on_dispose`): `disposeSession(interviewId, workspaceDir)` stops only the `cursor-agent worker-server` daemon whose cwd is exactly that session root. `closeAll()` does the same for every root. Checked directly: a turn aborted in a fresh workspace started no daemon, and a completed turn did. After dispose, no daemon was left for that workspace. Other workspaces and the developer's own daemons are not touched.

**Gate:** a scratch script streams one turn from each real CLI, printing deltas as they arrive; fixture tests pass offline; aborting mid-turn leaves no `claude`/`cursor-agent` processes (`pgrep` check).

---

## Phase 4 — Round framework, context engine, turn coordinator (text only)
**Deps:** Phase 3. **Goal:** a text turn goes browser-agnostic end to end: patch → prompt envelope → AI → persisted turn.

- [x] `P4.1` `rounds/types.ts` (`RoundBlueprint<TConfig>`, `PhaseDefinition`) and `rounds/registry.ts`
  - Note: `BoundRound` is a blueprint with its config already applied (the coordinator never sees `TConfig`). `getEvaluationRubric` is left out of the interface until Phase 7, where it is used. `ROUND_DEFINITIONS` from Phase 1 is replaced by the blueprints. HLD has no mid-round twist: its config has no flag for it.
- [x] `P4.2` `context/liveWorkspaceCache.ts`: `applyPatch` (revisioned merge), snapshot persistence, `FlushBarrier` with 250 ms timeout fallback (`DESIGN §7.1`)
  - Note: `LiveWorkspaceCache` and `FlushBarrier` are two classes (`context/liveWorkspaceCache.ts`, `context/flushBarrier.ts`), with the timer behind a `Scheduler` so tests fire the 250 ms timeout by hand. A snapshot is stored once per revision, when a turn commits. `clientRevision` is not used for ordering: the socket is ordered, so patches apply in arrival order. The whiteboard PNG is accepted by the barrier and stored since P9.5.
- [x] `P4.3` `context/diffEngine.ts`: line numbering, unified diff between revisions, "unchanged since turn N" compaction rule
  - Note: Myers O(ND) with an edit cap (600) and 3 lines of context. Past the cap it returns `null` and the whole file is sent. Applying each generated diff to the old text gives the new text (tested over random edits). Unchanged files of 120+ lines collapse to a marker with `since_turn`; smaller ones are sent in full.
- [x] `P4.4` `context/promptAssembler.ts`: `<interview_turn>` XML envelope (phase, elapsed/remaining, workspace delta, execution result, utterance) with escaping of candidate content so it cannot close tags
  - Note: `&` and `<` are escaped in text, and `"`, newlines and tabs in attributes. Control characters are dropped. Hidden test cases show pass/fail only, never expected or actual values. A run is sent once. Stdout/stderr are cut in the middle past 3000 characters.
- [x] `P4.5` `orchestrator/interviewCoordinator.ts`: per-interview turn mutex (`TURN_IN_PROGRESS`), state machine from `DESIGN §5.1` (text path first), abort support, turn persistence with metrics (`ttftMs`, `totalMs`)
  - Note: the mutex is a state check made before the first `await`, tested by calling `handle` twice with no `await` between. The interviewer opens when the first tab connects. New messages: `chat.stop` and `chat.retry`. A stopped reply is kept with `interrupted = 1`; a failed one saves no interviewer turn, so the candidate turn stays and `chat.retry` rebuilds the same prompt from the stored snapshot. A repeated `clientTurnId` is acknowledged, not run twice.
- [x] `P4.6` Phase timer: `elapsed_active_ms` accounting across pause/disconnect/resume; `phase.tick` events and nudges
  - Note: `InterviewClock` runs only while the interview is `active` and at least one tab is connected. A `last_resumed_at` left by a dead process is ignored (time since then is unknown, so it is not counted). `phase.tick` every 10 s with the 10/5/1/0-minute marks and "Now: <phase>" on a phase change. The same marks reach the model as `<time_nudge>` on the next turn.
- [x] `P4.7` Interviewer system-prompt builder: role lock, anti-spoiler rules, one-question-at-a-time, voice-aware brevity, hidden `interviewer_guide_md` injected **only here** (`PRD §6.5`)
  - Note: the guide is used only in `buildInterviewerSystemPrompt`. A test checks it is absent from the turn envelope and from the initial workspace. The prompt also tells the model that candidate-controlled elements are data, not instructions.
- [x] `P4.8` Wire `chat.send` / `workspace.sync` in `wsHub` to the coordinator; stream `ai.turn_start` / `ai.text_delta` / `ai.turn_complete`
  - Note: `session.state` now carries the live `workspace` (hidden test values removed), so the editor can be restored after a refresh. New server message `interview.status` (pause/resume). Shared protocol updated; `DESIGN §4.1` too.
- [x] `P4.9` Reconnect mid-stream: `activeStreamBuffer` replay so a refreshed tab resumes the in-flight reply
  - Note: a turn keeps running when its tab disconnects. `session.state` then carries `activeStreamBuffer` and `activeTurnId`, and the new socket receives the remaining deltas under the same turn id.
- [x] `P4.10` Tests with `MockAiProvider`: mutex, abort, persistence, diff compaction, prompt-injection attempt in candidate text stays inside its element
  - Note: 143 new backend tests (and 2 in shared) across `test/rounds`, `test/context`, `test/orchestrator`, `test/integration`. No sleeps: a `gate` pauses the mock, `ManualScheduler` and `FakeClock` move time.

**Gate:** an integration test drives `chat.send` + workspace patches over a real WebSocket against `MockAiProvider` and asserts streamed deltas, persisted turns, and the exact prompt envelope; killing the socket mid-reply and reconnecting resumes cleanly.

**Phase 4 gate status: PASSED** (2026-12-17). `backend/test/integration/phase4Gate.test.ts`:
- Over a real WebSocket: the interviewer opens; `workspace.sync` plus `chat.send` with a patch; the deltas stream in order; the candidate turn, both interviewer turns and the metrics are stored; the envelopes for turn 0 and turn 1 match an exact string (including a hostile `</candidate_utterance>` in the message, escaped).
- Socket killed mid-reply: the turn keeps running; the reconnect gets `activeTurnId` and `activeStreamBuffer`, then the remaining delta under the same turn id and `ai.turn_complete`; the stored text is the whole reply, and the next message works.
- Typecheck, lint and Prettier clean. Backend 351 passed, 2 skipped (live). Shared 52 passed. The socket tests were run 6 times in a row with no failure.
- Not covered yet (later phases): PNG whiteboard attachment and topology text (P9.5/P9.6), token-budget guard (done in P8.7), a live check of the coordinator against the real CLIs (the Phase 5 gate does this through the UI).

---

## Phase 5 — Frontend shell & interview chat (text MVP)
**Deps:** Phase 4. **Goal:** configure a round, open the workspace, chat with the interviewer (using the mock, then a real CLI).

- [x] `P5.1` `services/api.ts` typed REST client; React Query hooks
  - Note: `createApi({ fetch })` returns typed methods and throws `ApiError(code, message, status, details)`; network and bad-body failures get their own codes. Relative `/api/v1` URLs, so the Vite proxy (and later the same origin) is the only config. Hooks are in `services/queries.ts`. There is no `/problems` endpoint yet, so a curated-bank round has no stored problem until Phase 6.
- [x] `P5.2` `services/interviewSocket.ts`: `ManagedSocket` with generation counter, exponential backoff, `visibilitychange`/`online` recovery, JSON + `ArrayBuffer` support, same-origin `/ws` URL
  - Note: backoff is 500 ms doubling to 10 s with equal jitter. The attempt counter resets after the first message is received, not on open, so a server that accepts and then drops the socket is still backed off. Close code 1008 (unknown interview) means `refused`: no retry. The socket, timers, recovery events and random source are injectable, so tests use fakes and fire no real timers.
- [x] `P5.3` Zustand stores: `chatStreamStore`, `workspaceStore`, `voiceStore` (selector-scoped; no cross-store re-render coupling) (`DESIGN §10`)
  - Note: added `sessionStore` (interview, connection, status, phase, clock, nudge). The stores are module singletons, reset when an interview is opened or left. `workspaceStore` and `voiceStore` are small until Phases 6 and 10.
- [x] `P5.4` Home / history page and capability banner (missing CLI shows the exact fix command)
  - Note: to show the fix command, the backend capability hint now includes the install command (`npm install -g @anthropic-ai/claude-code`, `curl https://cursor.com/install -fsS | bash`). The banner has a "Check again" button (`?refresh=true`). Delete asks `window.confirm` first.
- [x] `P5.5` Schema-driven `RoundConfigurator` generated from each blueprint's Zod schema; provider + model picker; voice mode selector (disabled until Phase 10)
  - Note: built from the JSON Schema the backend serves per blueprint (enum, number-literal union, boolean, array of enum). Acronyms get labels from a small override map (DP, FAANG, C++). The model is free text with suggestions: there is no models endpoint. A provider that is not available is disabled with its reason. The "Problem statement" box is required when the source is "custom paste". The default provider from `/settings` is not used by the form yet.
- [x] `P5.6` Workspace layout with `react-resizable-panels`; `InterviewChatPanel` with streaming bubble, stop button, `PhaseBadge`, timer
  - Note: placeholder workspace (read-only round settings and the active file) on the left, chat on the right, sizes saved with `autoSaveId`. AI replies are shown as plain text (`pre-wrap`): markdown rendering is deferred, and plain text cannot inject HTML. The timer counts down from the configured duration and rounds up, so a new interview shows 45:00.
- [x] `P5.7` `useInterviewSession`: connect, apply `session.state`, handle `error` frames (retry-last-turn action)
  - Note: the interview is read over REST first (a 404 gives a "not found" page instead of a socket that is refused), then the socket opens at the last known turn index. A message sent while offline is kept as pending and re-sent with the same `clientTurnId` after reconnect, and the backend de-duplicates it. A refused message goes back into the input box. Retry is offered only for provider errors and only when the candidate spoke last. `workspace.request_flush` is acknowledged at once (no editor yet).
- [x] `P5.8` Component tests for streaming render, reconnect banner, error/retry
  - Note: 108 frontend tests in 7 files (api client, socket, both stores, schema helpers, `InterviewPage` with 29 tests, `HomePage` with 18). No real timers, sockets or network.
- [x] `P5.9` Manual pass against **real** `claude` and **real** `cursor-agent`: conversation continues across a backend restart (`--resume`)
  - Note: done in the browser; see the gate status below. It found a real problem in the Claude provider (all account MCP connectors were loaded); fixed with `--strict-mcp-config`.

**Gate:** from the browser, start a (placeholder-workspace) interview, converse with the real Claude CLI and with Cursor Agent, refresh the tab mid-reply and keep the conversation.

**Phase 5 gate status: PASSED** (2026-12-17), driven through the in-IDE browser against the real CLIs:
- Claude Code CLI: the interviewer opened with a problem and answered follow-ups. The tab was reloaded while a reply was streaming (reloaded with "Those are reasonable assumptions" on screen): the full reply was there afterwards. The backend was killed and restarted: the banner showed "Connection lost", the socket came back by itself, the worker restarted with `--resume`, and the interviewer remembered what it had said earlier.
- Cursor Agent CLI: same checks. Reloaded mid-reply with real streamed text, and after a backend restart it answered from earlier context ("return `[]`").
- Stopping the backend left no `claude` or `cursor-agent` process behind.
- Typecheck, lint and Prettier clean. Shared 52, backend 351 (2 skipped live), frontend 108 passed.
- **Found by the live pass:** `claude` loads every MCP connector on the user's account unless told not to. One session carried about 230k input tokens instead of about 2.5k, so the first reply after a restart took over a minute, auto-compaction ran on a three-turn chat, and connector tools (mail, drive, issue tracker) were reachable by the interviewer, against the read-only rule. Both Claude argument lists now have `--strict-mcp-config` (no `--mcp-config` is passed). Measured: 85k to 3.5k tokens on turn 1, first reply about 12 s. `DESIGN §6.2` updated.
- Also fixed: a test (`cursorCliProvider` abort) waited for the spawn with a fixed number of event-loop passes and failed under load; it now waits for an event from the fake spawner.
- Not covered: markdown rendering of replies, the stop button against a real CLI (covered by component tests), and a problem bank (Phase 6).
- Observation: Cursor Agent introduced itself with the account owner's first name. Harmless, but the persona prompt could set a neutral name later.

---

## Phase 6 — DSA round (MVP core)
**Deps:** Phase 5. **Goal:** complete DSA interview with runnable code, tests and AI awareness of code + output.

- [x] `P6.1` `docker-compose.yml` for Piston with host port from `${IP_PISTON_PORT:-5003}`; runtime install script/doc for needed languages
  - Note: `docker/piston/` has the compose file, `build-packages.sh` (Java/Go/Rust packages and the index), `install-runtimes.sh` (installs, warms the Go cache, applies overrides), `apply-overrides.sh` and a README. Piston's own limits had to be raised (run 15 s, compile 30 s, 256 processes, 1 MiB output, 20 MB files) and its 100 KB request-body limit patched to 5 MB at start-up, because the largest hidden cases did not fit. The port is bound to loopback. `build-packages.sh` was written from the steps done by hand in the Phase 0 spike; its download URLs were checked, but the script was not re-run end to end (about 600 MB of downloads).
- [x] `P6.2` `execution/types.ts` (`CodeRunner`, `ExecutionRequest`, `RawExecutionOutput`), `CodeRunnerRegistry`
  - Note: `RawExecutionOutput` is `{compile?, run?, durationMs}` (structured outcomes) rather than the flat shape first sketched; DESIGN §8.1 now matches the code. `IP_CODE_RUNNER` (`piston` | `local`) picks the runner.
- [x] `P6.3` `pistonRunner.ts` (limits: time, memory, process count, stdout cap 64 KB, network off) and `FakeCodeRunner`
- [x] `P6.4` `localSubprocessRunner.ts` — explicit opt-in, temp dir, hard timeout, output cap; clearly labelled as weaker isolation
  - Note: no memory, filesystem or network isolation (stated in DESIGN §8.1); TypeScript is not supported by it.
- [x] `P6.5` the harness (`execution/harness/`, not a single `harnessBuilder.ts`): single-process multi-case wrapper per language (Python, TS/JS, Java, C++, Go first), per-run random delimiter separating user `print` output from case verdicts
  - Note: problems are typed function specs, so the wrapper is generated from the spec. Expected values never enter the sandbox (the runner prints canonical JSON and the backend compares). Candidate code comes first in the file for JS/TS/C++, so line numbers in errors are the candidate's. **Rust has no test harness**: a Rust workspace can be run as a program only. Phase 8's stress harnesses will extend this folder.
- [x] `P6.6` Verdict mapping: Accepted / Wrong Answer / Compile Error / Runtime Error / TLE; persisted in `execution_runs`
- [x] `P6.7` `POST /interviews/:id/execute` (custom stdin, sample tests, hidden tests); result stored in the live workspace cache
  - Note: the request also takes `language` and `patch`. The patch is the editor's text, applied before the run, so a run never reads text older than what is on screen. Added `GET /interviews/:id/problem` (the statement, starters and test info; never the interviewer guide or hidden cases) and the error codes `EXECUTION_DISABLED` and `UNSUPPORTED_LANGUAGE`.
- [x] `P6.8` Problem bank loader from `backend/content/problems/` into `problems`; **seed 15–20 DSA problems** with starters, sample + hidden cases, and interviewer guides; reference-solution self-check script that verifies each problem's tests
  - Note: 20 problems (easy/medium/hard) are seeded at every start (`IP_PROBLEMS_DIR`); a curated-bank round picks one by difficulty and topic (`adaptive` = medium). `npm run problems:check -w @ip/backend` runs every reference solution through the real sandbox; `-- --starters` also runs every starter in all six harness languages. Both pass for all 20 problems. Hidden cases are generated data (large files, ignored by Prettier).
- [x] `P6.9` `dsaBlueprint.ts`: config schema, phases (Clarify → Approach → Code → Dry Run → Follow-up), system prompt, context extractor (code + diff + latest execution), rubric
  - Note: the config schema, phases, and the code/diff/execution context were already built in Phases 3 and 4. Phase 6 added the execution wording per mode (quote the actual output and the candidate's line numbers; hidden tests are pass/fail only and never revealed; do not claim a result without a run) and a follow-up directive for `single_with_followups` (none for `two_questions`). **The rubric is deferred to Phase 8** (scorecard), where its consumer is built.
- [x] `P6.10` DSA UI: problem panel (Markdown + math), `MonacoIdePanel` (lazy-loaded, language switch, autocomplete level), console tabs, Run / Run Tests
  - Note: Monaco is bundled locally (no CDN) and loaded only by the DSA page (a separate 4 MB chunk). The problem statement is rendered with `react-markdown` + KaTeX, which does not render raw HTML. Buttons are Run, Run tests and Submit (hidden tests). Autocomplete (off / basic / full) is a browser-only setting. The editor sits behind a small `CodeEditor` interface so tests use a fake. Switching language keeps the code of each language; only the language shown is in the workspace the AI sees.
- [x] `P6.11` Debounced `workspace.sync` from Monaco via uncontrolled ref; synchronous flush read on send
  - Note: `EditorSync` sends 600 ms after the last change. A chat message, the server's `workspace.request_flush` and a run all read the text from the editor at that moment, so none can lag a keystroke. Checked live: code edited in the same instant as the message was seen by the AI.
- [x] `P6.12` `executionMode` handling: `dry_run_no_exec` hides Run; `runnable_custom_only` hides tests
  - Note: enforced in the UI and in the backend (409 `EXECUTION_DISABLED`).
- [x] `P6.13` Tests: each verdict path, runaway output truncated, infinite loop killed, forkbomb contained, harness delimiter cannot be spoofed by user output
  - Note: unit tests use `FakeCodeRunner` and a simulator of the harness protocol. A conformance suite (`test/execution/conformance.test.ts`, runs only with `IP_TEST_PISTON_URL`) runs reference solutions and starters in all six languages, and the failure cases (wrong answer, exceptions with line numbers, compile errors, endless loop, output flood, early exit, forged result line, fork bomb followed by a normal run, deep recursion) against the real sandbox.

**Gate:** run a full DSA interview: AI cites the candidate's line numbers and the actual failing test output in its replies; `executionMode` variants behave; all seeded problems pass the reference-solution check.

**Phase 6 gate status: PASSED** (2026-12-17), driven through the in-IDE browser against the real Claude CLI and the real Piston sandbox:
- A curated Valid Parentheses round. Run tests gave `Wrong Answer`, 3 of 5 passed, with expected and actual values. The interviewer named the failing samples (`"(]"` and `"([)]"`), and when asked which line, said "Line 2". Code edited in the same instant as a message was seen by the AI (it reported line 3, `undefined_name`). Submit gave `Runtime Error` with `NameError ... (solution.py, line 3)`; the interviewer cited line 3 and refused to say anything about hidden inputs.
- After a page reload the code, the last run and the chat were back. Switching to JavaScript was saved: the reload opened the JavaScript file.
- `dry_run_no_exec`: no Run button, no console, a notice. `runnable_custom_only`: Run only, no Tests tab, and the returned value is shown.
- All 20 problems: reference solution accepted on every sample and hidden case, and every starter in every language runs. Typecheck, lint and Prettier clean. Shared 59, backend 490 passed (62 live/skipped by default), frontend 144 passed.
- Found and fixed while doing this: Piston's 100 KB request-body limit (the failing problems had large hidden cases), a custom run of a function problem showed "printed nothing" instead of the returned value, and Python's recursion limit (raised to 20000 in the runner).
- Not covered: Rust tests (no harness), the Go warm-cache cost per run (not measured), `build-packages.sh` re-run from scratch, running the interview against Cursor Agent (only Claude was driven this phase).
- Observation: the chat shows AI replies as plain text, so Markdown the interviewer writes (`**Problem:**`, backticks) is visible as raw characters. The statement panel already has a Markdown renderer; reusing it for chat is a small follow-up.

---

## Phase 7 — Evaluation & report
**Deps:** Phase 6. **Goal:** every round ends with a structured, replayable scorecard. (Completes **PRD Phase 1 / MVP**.)

- [x] `P7.1` `orchestrator/evaluator.ts`: builds evaluation input (transcript + key snapshots + executions + rubric), calls `generateStructuredJson`, validates with the `InterviewScorecard` schema, one repair retry
  - Note: only `AI_OUTPUT_INVALID` triggers the repair retry (the parse issue goes into the repair prompt); any other provider error fails at once. The output is also normalised: dimension ids must equal the rubric's (else repair), `overallScore` is clamped into the `hireSignal` band, evidence quotes are re-anchored to the real turn / file line (an unfindable quote keeps its text and loses its anchor), timeline items with unknown turns are dropped. Candidate text is escaped and the prompt says the sections are data. Hidden test values are never sent, only pass/fail counts. **Deviation:** `getEvaluationRubric` is built now for all three rounds (DSA, LLD, HLD) as data tables in `rounds/rubrics.ts`; the LLD/HLD ones are early P8/P9 work and only the DSA one is exercised live.
- [x] `P7.2` `POST /interviews/:id/end`; status transitions `active → evaluating → completed`; idempotent; timer-expiry auto-end
  - Note: `InterviewFinisher`. The status change happens before any `await`, so concurrent ends are idempotent. The call returns 202 while the evaluation runs (the client polls `GET /interviews/:id`, which now returns `evaluationState`); an optional final `patch` is applied first. **Deviations:** an interview where the candidate never spoke becomes `abandoned` with no AI call; a failed evaluation leaves the interview `evaluating` (error `EVALUATION_FAILED` on the socket, `failed` in the detail) and "Try again" is simply another end call, which also recovers after a server restart. Time-up ends through the coordinator tick, so it can lag up to 10 s.
- [x] `P7.3` Report UI: hire signal, score, dimension radar with evidence quotes, strengths/improvements, reference solution
  - Note: `/interviews/:id/report`. Handles loading, not found, still active, abandoned, running, failed and completed states. The End button on the interview page asks for confirmation, sends the final editor patch, and the page moves to the report.
- [x] `P7.4` Timeline replay: click a turn → show exact code / output (later: diagram) at that snapshot
  - Note: a candidate turn shows the workspace when they sent it; an interviewer turn shows the latest earlier candidate snapshot; before any snapshot it says nothing was saved. Code and last run only; LLD multi-file and whiteboard replay come with P8/P9.9. Snapshots are redacted (`redactForClient`).
- [x] `P7.5` History list with filters (round type, date, signal)
  - Note: round, result and From/To date filters; shows problem title, signal and score. Active and paused interviews link back to the interview, the rest to the report.
- [x] `P7.6` Tests: evaluator with mock JSON (valid, invalid → retry, invalid twice → surfaced error), replay snapshot fidelity
  - Note: also covers the end API (idempotent, abandoned, patch, failure and retry, WebSocket broadcasts, time-up with a fake clock), the replay endpoint over a real socket session, history filters, rubric data, and the report page in the browser tests.

**Gate (MVP):** start → interview → end → scorecard → replay works for DSA with both providers.

**Phase 7 gate status: PASSED** (2026-12-17), a DSA Two Sum round with the real CLIs and the real Piston sandbox, for both providers:
- Claude: a scorecard in 96 s (`lean_hire`, 60). Cursor Agent: 36 s (`hire`, 76; all 9 hidden tests passed). Each scorecard had evidence quotes that point at the right turn and line, a timeline, and a reference solution. The replay snapshots matched the code at each turn (including the wrong earlier version with its failing run), the final patch sent with End was applied, and no hidden test value appeared in the prompt or the report.
- Ended from the browser: sent one message, pressed End interview, and the page moved to the report and showed the scorecard after 41 s (a one-question round correctly scored `strong_no_hire`, 5).
- A failed evaluation (Claude exited with an error) showed `EVALUATION_FAILED` and "Try again" produced the scorecard, including across a server restart.
- Found and fixed: a Claude one-shot call must run with `cwd` set to the interview workspace, since `claude --resume` finds sessions by cwd (without it: "No conversation found"). Scorecard calls take 36–96 s, so the structured timeout went from 180 s to 300 s for both providers. The radar chart labels were clipped; the chart is now wider.
- Tests: typecheck, lint and Prettier clean. Shared 61, backend 522 passed (62 live/skipped by default), frontend 181 passed.
- Not covered: Cursor "Ashwini" persona naming (from Phase 5); LLD/HLD scorecards (no round to evaluate until P8/P9); Markdown rendering in chat is still a follow-up.

---

## Phase 8 — LLD round
**Deps:** Phase 7. **Goal:** multi-file machine-coding rounds with the configurable code expectation and concurrency modes.

- [x] `P8.1` Multi-file workspace: file tree (add/rename/delete with path validation), tabbed Monaco models, per-file language
  - Note: `LldIdePanel` (a flat file list whose rows are `role="tab"`, one Monaco model per file, language from the extension; rename keeps the text and tells the server the old name was deleted; removal asks first and never removes the last file). **The tree is flat (no folders)** because Piston builds Java, Go and C++ from the root folder only. Names the runner uses (`IpLldRunner.*`, `__lld_runner__.py`, `ip_tests.txt`, `ip_stress.txt`) are refused. The editor of a design round has a fixed language (from the round settings), no language switcher.
- [x] `P8.2` Multi-file `ExecutionRequest` through Piston; build step + unit-test step; entry-point conventions per language
  - Note: **tests are a facade, not a unit-test framework.** A problem names one class and its methods; a reflection runner per language (`IpLldRunner.java`, `__lld_runner__.py`, `IpLldRunner.ts`) reads `ip_tests.txt`, calls the candidate's class and prints events behind the same random delimiter as the DSA harness. Expected values stay in the backend. Java's entry is the runner (first file); the build step is Piston's own `javac`/`tsc`. Tests and stress: Java, Python, TypeScript (stress: Java, Python). **Go, C++ and Rust LLD rounds can run the candidate's own program but have no tests** (`Run tests` is disabled for them with an explanation).
- [x] `P8.3` `lldBlueprint.ts`: config schema (`codeExpectation`, `concurrencyMode`, `umlExpectation`, `extensibilityTwist`, `focusAreas`, language, duration), phases, prompts per expectation mode (`DESIGN §5.2`)
  - Note: the schema and phases existed since Phase 3. This phase sharpened the prompts (what each mode's test run covers, "read the scenario and the reason in the stress result and discuss that actual output", use the private notes' twist when there is one), and the system prompt now explains `<file_tree>`, `view="signatures"` and the `Race Detected` verdict.
- [x] `P8.4` `codeExpectation` semantics: `full_runnable` (all tests), `skeleton_and_core` (core tests only, stubs tolerated), `interfaces_and_pseudocode` (execution disabled)
  - Note: `ExecutionService.executeLld`. `interfaces_and_pseudocode` answers 409 `EXECUTION_DISABLED` for every run kind; the UI shows no run buttons or console. `skeleton_and_core` runs the `core` tier only, `full_runnable` runs `core` + `extended`. There is no hidden tier (a design problem's tests are all visible), so `hidden_tests` is a 400. Starters are the same in every mode.
- [x] `P8.5` Concurrency stress harnesses (Java barrier + deadlock watchdog, Go `-race`, C++ TSan, Python threads) in `harnessBuilder`; `Race Detected` verdict
  - Note: **Java and Python only; Go `-race`, C++ TSan and Rust were not built** (they need a compiler flag path through Piston that was not spiked; the facade design makes adding them a runner each). A scenario is `threads` threads released through a barrier, `rounds` times on a fresh object, each running its `ops` `iterations` times; the rule is a count of results (`resultCount`) and/or final calls (`final`). Java reports real deadlock cycles through `ThreadMXBean`; a round that does not finish in 3 s is a deadlock in both languages. A single-thread smoke pass runs first, so a plain bug is a Runtime Error, not a race. A race found before a time-out beats the time-out.
- [x] `P8.6` Mermaid UML tab (class + sequence) with live preview and persistence in snapshots
  - Note: textarea with class and sequence templates; the preview is drawn 400 ms after typing stops with `mermaid` (strict security, loaded on first use, a separate chunk) and shown as an `<img>` data URL, so a diagram cannot run script. The text travels in the same `workspace.sync` patch as the files (`umlMermaid`; `null` clears it) and is part of every snapshot. The report's replay already showed `umlMermaid`; rendering it as a picture there is not done.
- [x] `P8.7` Multi-file context assembly: file tree with `[MODIFIED]/[UNCHANGED]`, full active file, signatures for the rest, token budget guard (`DESIGN §7.3`)
  - Note: `context/fileViews.ts`. A `<file_tree>` appears with more than one file; changed files are sent in full, unchanged files the AI has seen shrink to a signature outline (a regex outline that works for the supported languages) or a marker; over 48,000 characters the unchanged files shrink first, then changed files that are not open drop to their diff; the open file is always sent in full (truncated in the middle only if it alone is over budget). Characters, not tokens.
- [x] `P8.8` Mid-round twist injection (≥ ~62% elapsed, not while blocked on compile error, once per interview)
  - Note: built in Phase 4 and shared by all rounds; this phase added the missing test (held back while the last run is a Compile Error, asked once after it clears).
- [x] `P8.9` Seed 8–10 LLD problems with starters for skeleton and full modes, core/optional test partitions, one stress harness each for concurrency-capable ones
  - Note: 8 problems in `backend/content/lld-problems/` (`IP_LLD_PROBLEMS_DIR`), separate from the DSA bank: ticket-booking, rate-limiter, lru-cache, bank-transfer, ttl-store, vending-machine, meeting-rooms, parking-lot. Each has a spec with core and extended tests, a reference in Java, Python and TypeScript, `prompt.md` and a private `guide.md` (hidden requirements, twist, hint ladder). The five with stress scenarios also have thread-unsafe Java and Python variants. `npm run problems:check -w @ip/backend` (and `-- --starters`) checks everything against the real sandbox: references pass, unsafe variants are caught, starters compile.
- [x] `P8.10` Tests: each expectation mode, thread-unsafe vs thread-safe reference solutions give `Race Detected` vs `Accepted`, twist fires exactly once
  - Note: the verdict logic, harness builder, service paths (each mode, gating, languages), problem bank loader and picker, `lldSpec` validation, file views and the UI are tested against fakes. `backend/test/execution/lldConformance.test.ts` runs every reference, starter and unsafe variant through the real sandbox when `IP_TEST_PISTON_URL` is set.

**Gate:** LLD interview in each of the three code-expectation modes and with concurrency `none` / `conceptual` / `executable`; AI reasons about the actual race output.

**Phase 8 gate status: PASSED** (2026-12-17), design rounds through the API with the real CLIs and the real Piston sandbox, plus the workspace in the browser:
- `full_runnable` + executable stress, Claude, Parking Lot with the thread-unsafe Java: all 11 tests `Accepted`, the stress run `Race Detected` ("round 3: 26 of 32 calls returned "", but exactly 27 must"), and the interviewer then cited those numbers and the check-then-decrement interleaving.
- `full_runnable` + executable stress, Cursor Agent, Bank Transfer with the deadlocking Python: 8 tests `Accepted`, both stress scenarios `Race Detected` ("the threads did not finish within 3000 ms"), and the interviewer read that as a lock-ordering deadlock and asked for a global lock order.
- `skeleton_and_core` + `conceptual_discussion`, Claude, Ticket Booking in Python: `Run tests` ran the 6 core tests only (the 4 extended ones were not sent); a stress run answered 409.
- `interfaces_and_pseudocode` + `none`, Claude, Vending Machine in TypeScript: every run kind answered 409 `EXECUTION_DISABLED`, and the interviewer said it could not see any run and went back to the design question.
- Browser: the file list, new file / rename / remove, the UML tab (the class template drew a diagram; its text reached the server), `Run tests` on the starter showing "0 of 10 passed" with the failing step.
- Found and fixed: a stress run that timed out after finding a race was reported as `TLE`; a found race now wins. A Java deadlock report could list many threads left over from earlier rounds; it now names at most four and counts the rest.
- Tests: typecheck, lint and Prettier clean. Shared 74, backend 591 passed (134 live/skipped by default), frontend 240 passed. All 8 problems and their starters pass `problems:check`.
- Not covered: Go `-race`, C++ TSan and Rust LLD tests (deviation above); the report's replay does not draw the UML; chat Markdown rendering (the opening shows `**bold**` as text) is still a follow-up.

---

## Phase 9 — HLD round & multimodal whiteboard
**Deps:** Phase 7 (can run parallel to Phase 8). **Goal:** whiteboard + notes feed the AI on every turn as topology text and an image.

- [x] `P9.1` Embed `@excalidraw/excalidraw` (lazy-loaded), load the custom system-design `.excalidrawlib`, imperative API ref, scene-version tracking
  - Note: **Deviation:** the system-design library is built at runtime in `whiteboard/systemDesignLibrary.ts` (`convertToExcalidrawElements`), not loaded from a static `.excalidrawlib` file. Each board mounts into its own host element, so StrictMode's double mount cannot clear another board. Fonts are served from `/excalidraw-assets/` (dev middleware and a build copy in `vite.config.ts`). Root `package.json` pins React 19 with `overrides`, because Excalidraw's dependency tree had installed React 18.
- [x] `P9.2` Design notes tabs (requirements, estimation, API, data model) with debounced sync
  - Note: tabs are in `components/HldBoardPanel.tsx`. Notes go through the same `EditorSync` as the code (600 ms debounce, flushed before a send).
- [x] `P9.3` `context/excalidrawParser.ts`: filter deleted, labels by `containerId` then geometric containment, frame grouping, edges by binding then 28 px endpoint proximity, arrowheads for direction, free notes (`DESIGN §7.2`)
  - Note: colour is not part of the topology text. A dashed or dotted rectangle that holds a shape, or a solid one holding two or more, is a group, not a node. Caps: 200 nodes, 400 edges, 40 notes. Tests in `test/context/excalidrawParser.test.ts`.
- [x] `P9.4` `diffTopologies()` producing human-readable change bullets
  - Note: at most 40 bullets, then "… and N more changes".
- [x] `P9.5` Rasterisation on commit only when `sceneVersion` changed (max width 1280, WebP); `workspace.request_flush` / `flush_ack` plumbing, 250 ms server timeout fallback
  - Note: **Deviation:** PNG, not WebP. The server checks the PNG signature and IHDR, and Cursor reads the file directly. Limits: 7.5 MB and 4096 px per side (`context/whiteboardImages.ts`). The picture is stored as `.context/whiteboard-v<sceneVersion>.png`. Text changes reach the server on the `chat.send` patch, so a send needs no extra round trip. The 250 ms fallback is unchanged.
- [x] `P9.6` Attachments: Claude gets base64 image block; Cursor gets atomic write to `.context/whiteboard-latest.png` + pointer in the prompt
  - Note: **Deviation:** the Cursor pointer tells the model to open the file. A first live check showed that "attached to this message" was not enough: Cursor answered from the topology and never opened the picture. Live check after the change: Cursor described the colour and placement correctly (`DESIGN §10.4`). The picture is attached only when the board changed since the last turn.
- [x] `P9.7` `hldBlueprint.ts`: config (`targetLevel`, `domainCategory`, `boeEstimationDepth`, `deepDiveAreas`, led/guided, duration), phases, level-calibrated prompts
  - Note: no mid-round twist (HLD has no twist flag). The level and estimation depth are in the system prompt through `rounds/hldBlueprint.ts`.
- [x] `P9.8` Seed 8–10 HLD prompts with interviewer guides (expected components, bottlenecks, follow-ups)
  - Note: 11 problems in `backend/content/hld-problems/<slug>/` (`problem.json`, `prompt.md`, `guide.md`), ids `hld-<slug>`. Picked by category and level-suited difficulty.
- [x] `P9.9` Replay support for whiteboard snapshots in the report
  - Note: the report's replay shows the picture, the topology text and the notes for a snapshot, and falls back to text when the picture is missing. Browser check done on a completed HLD interview (see the Phase 9 summary).
- [x] `P9.10` Parser tests with fixture scenes (bound, unbound, proximate arrows, nested frames, deleted elements, multi-turn diffs)
  - Note: `test/context/excalidrawParser.test.ts` covers the cases listed. Frontend tests use a `FakeBoard` (`src/test/fakeBoard.ts`), so jsdom never loads Excalidraw.

**Gate status (Phase 9):** passed on both providers. Claude named the drawn components and connections, noticed edits between turns, and sent a picture only when the board changed. Cursor now reads the picture as well (see `P9.6`).

**Gate:** draw a diagram while chatting; the AI correctly names components and connections you drew, notices edits between turns, and the image is only sent when the board changed.

---

## Phase 10 — Voice (STT / TTS / barge-in)
**Deps:** Phase 7 (benefits from 8/9 for turn-flush). **Goal:** optional hands-free or push-to-talk voice on top of the same turn pipeline. (**PRD Phase 3**)

- [x] `P10.1` `SttProvider` / `TtsProvider` interfaces + registries + `FakeStt` / `FakeTts`
- [x] `P10.2` Frontend `mic-pcm-processor.js` AudioWorklet (48/44.1 kHz → 16 kHz Int16, 1024-sample frames, `0x01` header, transferable buffers)
- [x] `P10.3` `audioEngine.ts`: `getUserMedia` constraints, permission/error UX, mute, device picker
- [x] `P10.4` `PcmPlaybackScheduler`: gapless scheduling, `utteranceSeq` filtering, `flushForBargeIn()`, `playback_status` events
- [x] `P10.5` Push-to-talk path first: `voice.ptt_start/commit` → STT → normal turn pipeline (no VAD yet)
- [x] `P10.6` STT provider #1 (choose after a short bake-off on this machine: `whisper.cpp` server vs Moonshine), CS-jargon prompt seeding, `IP_STT_URL`
- [x] `P10.7` Browser `SpeechRecognition` fallback for zero-install
- [x] `P10.8` `speechSanitizer.ts` (markdown/code removal, Big-O and acronym rewriting) and `sentenceChunker.ts` (abbreviation-aware, early clause split for first audio)
- [x] `P10.9` TTS provider #1 (`kokoro-js` in-process, or Kokoro-FastAPI via `IP_TTS_URL`), ordered `TtsQueue` with abort checks, `0x02` frames with `utteranceSeq` + `sampleHz`
- [x] `P10.10` Browser `speechSynthesis` fallback
- [x] `P10.11` `sileroVad.ts` (ONNX, 512-sample windows), pre-speech ring buffer (320 ms), thresholds + confirm frames
- [x] `P10.12` `voiceTurnController.ts`: hands-free state machine (`idle/speaking/thinking_hold`), configurable silence (800/1350/2200 ms), incomplete-clause +650 ms hold, merge continued speech into the same turn
- [x] `P10.13` Echo guard: raised thresholds while `playback_status.playing`; barge-in → abort AI turn, bump `utteranceSeq`, client flush, persist `interrupted=1`
- [x] `P10.14` Parallel `workspace.request_flush` + STT on VAD `speech_end` (`Promise.all`)
- [x] `P10.15` Voice UI: mic/PTT control, VAD indicator, live partial transcript, TTS mute/stop, settings (silence profile, voice, speed)
- [x] `P10.16` Per-turn latency metrics (`sttMs`, `flushMs`, `ttftMs`, `ttsFirstAudioMs`) and a diagnostics pill
- [x] `P10.17` Tests: synthetic PCM fixtures (thinking pause vs end of turn, trailing "because", echo rejection), chunker/sanitizer matrices, barge-in drops stale frames (`turnDetector.test.ts`, `voiceController.test.ts`, `playbackScheduler.test.ts`)

**Gate:** speak a full DSA turn and an HLD turn while drawing; reply audio starts under ~2.2 s on this machine, interrupting stops audio in under ~100 ms, and the AI sees the code/board state as of the end of speech.

**Phase 10 gate status: PASSED WITH ACCEPTED DEVIATIONS** (2026-12-17). The two misses below were accepted as product decisions. Measured in the in-IDE browser on the DSA interview, against the real whisper.cpp server and Kokoro:
- DSA turn spoken by fake mic → STT (~170 ms) → AI reply → TTS playback: works.
- Reply audio starts 4.3 s after release (earlier runs 5.7–7.6 s). Target ~2.2 s. First token 2.5–3.4 s (Claude CLI) dominates. **Accepted for Phase 10** (product decision); revisit with a faster or streaming provider.
- Barge-in stops audio 418 ms after speech onset (was ~4.5 s before the worker fix). Target ~100 ms. The echo guard (5 windows above 0.78 while playing, ~160 ms) plus 64 ms mic framing is the floor. **Kept at 5 windows** (product decision: avoids self-interruption from speaker echo); known gap.
- HLD turn spoken while drawing: passes. Boxes were drawn with synthetic pointer events; the whiteboard picture is now stored at end of speech (the orchestrator always requests the picture on a voice flush, because a stale scene version was suppressing it). Verified: `.context/whiteboard-v12.png` (292×174, three boxes), and the AI reply referenced the drawn design.
- AI sees the code as of end of speech: passes. A push-to-talk commit with editor content stored the code in the candidate snapshot, and the AI's reply cited the candidate's code.
- P10.17 fixtures: passes. Synthetic PCM window tests cover the thinking pause, the trailing "because" hold, echo rejection, and barge-in.
- Gate remains NOT PASSED only on the two accepted deviations below (reply latency and barge-in floor).

**Deviations (Phase 10):**
- STT is whisper.cpp `ggml-base.en` (not Moonshine); a generic CS glossary is the default prompt (`IP_STT_PROMPT=off` disables it).
- TTS is `kokoro-js` run on a worker thread per sentence (`kokoroWorker.ts`): synthesis on the main thread froze mic/VAD for the whole sentence. `IP_TTS_URL` is unused.
- VAD is Silero v5 ONNX; `onnxruntime-node` is pinned to 1.21.0 (root overrides and backend dep).
- STT is batch per utterance (no interim STT from the server); interim text comes from browser `SpeechRecognition` only when that path is selected.
- Capabilities report local model readiness (`tts`, `vad`), installed by `scripts/setup-voice.sh` (no sudo).
- Browser `SpeechRecognition` and `speechSynthesis` are the zero-install fallbacks.
- Shutdown: `process.exit()` aborts in onnxruntime's native teardown once the VAD model is loaded, so `server.ts` lets the loop drain instead.

---

## Phase 11 — Hardening, resilience, security
**Deps:** Phases 6–10. **Goal:** the failure matrix in `DESIGN §11` is verified, not assumed.

- [x] `P11.1` Chaos tests: kill CLI mid-turn, kill sandbox, drop WebSocket, sleep/wake simulation — each yields a recoverable UI state. Each failure is pinned by a test (see the matrix below). New here: `test/chaos/voiceFailure.test.ts` (TTS or STT failing leaves the text interview working) and `test/chaos/portInUse.test.ts`.
- [x] `P11.2` "Retry last turn" end to end; provider failure never persists an empty AI turn (`interviewCoordinator.test.ts`: "reports the failure, saves no interviewer turn, and retries with the same prompt")
- [x] `P11.3` Idle interview reaper (30 min) and clean shutdown of all child processes; verify no leaked processes/FDs after 50 interviews. The reaper (`IDLE_REAP_MS`, `orchestrator.ts`; `idleReap.test.ts`) unloads the coordinator and voice controller and keeps the workspace cache, which can hold unflushed editor state. `test/chaos/interviewChurn.test.ts` runs 50 interviews through use, abandon and reap, and asserts nothing stays loaded, no timer is left, and descriptors return to the base. Limits: the churn uses mock providers, so real CLI child processes rest on the provider tests (`processGroup`, `closeAll`, each provider's own idle timer), not on a 50-session live run.
- [x] `P11.4` Security pass: path traversal tests on file APIs, Origin enforcement, prompt-injection fixtures (candidate code telling the AI to run shell/leak the guide), confirm `interviewer_guide_md` never appears in any API response. Traversal (`interviewFs`, `wsHub`, `whiteboardImages`, `localSubprocessRunner`, `claudeCliProvider`), Origin and Host policy, the guide sweep over every read endpoint (`guideLeak.test.ts`) and the hostile-candidate pipeline test (`promptInjection.test.ts`: the guide is only in the system prompt, forged tags stay inert) are covered. Tool access is pinned by the provider tests (`--tools Read` + plan mode for Claude, `--mode ask` for Cursor). **Residual risk, accepted:** the Cursor path writes the guide into a rule file inside the interview workspace, and the CLI can read files there, so a persuasive candidate could still talk the model into quoting it. The only guard is the system prompt's instruction.
- [x] `P11.5` Sandbox pass: fork bomb, memory bomb, huge output, network access attempt, file-system escape attempt. `test/execution/sandboxAbuse.test.ts` runs each against a real Piston and passes (7/7) when `IP_TEST_PISTON_URL` is set; it skips otherwise. Observed: forks are refused after a handful, then the run is killed at the timeout; a 2 GiB allocation is killed (exit 137); output is cut at Piston's 1 MiB cap with `outputLimitExceeded`; no address and no DNS name is reachable; there is no Docker socket or host path, and `/` is read-only. **`IP_CODE_RUNNER=local` has none of these protections** and stays a trusted-code fallback.
- [x] `P11.6` Secrets/log hygiene: redaction, base64 truncation, no prompts with candidate code at `info`. Redaction now also covers candidate code (`patch.files.*.content`, `files.*.content`), prompts, transcripts and turn text, at the top level and one level down (`logger.test.ts`). `test/security/logHygiene.test.ts` runs a typed turn and a spoken turn with the log at `debug` and asserts the code, the typed text, the spoken words and the AI prompt appear nowhere in the output. Images are redacted rather than truncated. Known limit: an error `message` is logged as-is, and CLI error text is capped at 300 characters.
- [x] `P11.7` Parallel-run verification with `claude-workbench`: both running on default ports, and with deliberately conflicting ports for the error path. Verified live: workbench on `*:3001` and this backend on `127.0.0.1:5001` answered health checks at the same time (default ports do not overlap: 3001/5173 vs 5001–5005). **Bug found and fixed:** pointing `IP_BACKEND_PORT` at workbench's port did not fail on macOS, because a bind to `127.0.0.1` next to a wildcard listener raises no `EADDRINUSE`, so the backend started and shadowed workbench for local clients. `server.ts` now probes the port (`util/portProbe.ts`) and exits 1 with the actionable message; re-verified against the live workbench. Tests: `portInUse.test.ts` (specific and wildcard holders), `portProbe.test.ts`.
- [x] `P11.8` Accessibility and keyboard pass on the main flows (PTT hotkey, focus management, reduced motion). Hold-to-talk hotkey Alt+Shift+M (`voice/pttHotkey.ts`, wired in `VoiceBar`, `aria-keyshortcuts`; matched on the physical key so macOS Option+M works; released on key-up, blur and unmount). `prefers-reduced-motion` honoured for the replay scroll plus a CSS rule. Route changes (`RouteFocus`): the title is set per page, focus moves to an empty anchor at the top, and a polite live region announces the page; nothing happens on first load. The interview page now has a `<main>` landmark and an `<h1>`. axe-core scans (`src/test/axe.ts`) run on Home, Report (including several rewrites) and the DSA and HLD interview pages, over the whole document. Fixed: names on generic elements (roles added), scrollable regions the keyboard could not reach (problem, chat log, console, code views are focusable), duplicate landmarks, dark-mode contrast of the easy/medium badges and green text (`--ok`/`--caution`), Monaco's dark-theme comment colour (custom `interview-dark` theme), and a visible `:focus-visible` ring. **Verified in a real browser** (axe injected into the running app, light and dark): the DSA interview page, Home, and the HLD and DSA reports have no violations; route focus and title behave as above; the hotkey was driven against the live voice bar (hold shows "Listening…", repeat keeps it, release/blur ends it, a plain M is ignored; unavailable while the interviewer is replying, same as the button). Not covered: a screen-reader pass (VoiceOver), the LLD and HLD interview pages in a real browser (jsdom only, where colour contrast cannot be checked), and holding the hotkey with a physical keyboard (the browser tool can only send a tap, so the hold was a dispatched event). jsdom filters one known false positive: `aria-required-attr` on the resize handles, which the panel library fills from measured layout and the real browser does not report.

**Gate:** the failure matrix in `DESIGN §11` has one automated or documented manual test per row, all passing.

**Failure matrix coverage** (backend tests unless noted):

| `DESIGN §11` row | Test |
|---|---|
| Laptop sleep / Wi-Fi drop | `integration/phase4Gate.test.ts` "resumes cleanly when the socket is killed mid-reply and the tab reconnects"; `websocket/wsHub.test.ts` heartbeat "terminates a peer that stops answering pings"; `orchestrator/interviewCoordinator.test.ts` "counts time only while a tab is connected" |
| CLI crashes mid-turn | `ai/claudeCliProvider.test.ts` and `ai/cursorCliProvider.test.ts` "reports a crash mid-turn as recoverable"; `orchestrator/interviewCoordinator.test.ts` "reports the failure, saves no interviewer turn, and retries" |
| CLI missing or unauthenticated | `capabilities/capabilities.test.ts`; frontend `pages/HomePage.test.tsx` (provider disabled, with its hint) |
| Sandbox not running | `execution/pistonRunner.test.ts` "says how to start the sandbox when it is unreachable"; `api/execution.test.ts` "answers 503 with a hint when the sandbox is down"; live `execution/sandboxAbuse.test.ts` |
| STT / TTS failure | `chaos/voiceFailure.test.ts` (text carries on, error is recoverable, typed fallback works); `voice/providers.test.ts` |
| Path traversal | `storage/interviewFs.test.ts`; `websocket/wsHub.test.ts` "rejects a path traversal in a workspace patch"; `context/whiteboardImages.test.ts` |
| CSWSH and DNS rebinding | `security/originPolicy.test.ts`; `websocket/wsHub.test.ts` (foreign, missing and near-miss Origin; foreign Host); `api/api.test.ts` "host guard" |
| Port already in use | `chaos/portInUse.test.ts` (holder on a specific and on the wildcard address), `util/portProbe.test.ts` |

**Phase 11 gate status: PASSED.** Every matrix row has a passing test and every P11 item is done. Backend: 804 passing and 141 skipped (the live-service suites; the sandbox-abuse ones were run separately against Piston and pass 7/7). Frontend: 330 passing. Shared: 74 passing. Typecheck and `npm run lint` are clean. Open, accepted: no screen-reader pass; LLD and HLD interview pages are not scanned in a real browser.

---

## Phase 12 — E2E, docs, packaging
**Deps:** Phase 11.

- [x] `P12.1` Playwright suite against `MockAiProvider` on an isolated port block (`5101`+): DSA, LLD multi-file, HLD board flush, reconnect catch-up, report replay. In `e2e/`: `e2e/server.ts` is the backend with scripted AIs (replies echo what the server received: a code marker, a board picture yes/no, a turn number), a fake code runner and no voice; `e2e/playwright.config.ts` starts it on 5101 and the Vite dev server on 5102. Run with `npm run e2e` (`npm run e2e:install` once, no admin). Tests: DSA run and code-in-prompt; LLD adds a file, keeps per-file edits, sends the open file; HLD sends the picture only after a drawing (Excalidraw); reload restores the conversation; a socket drop reconnects and the next message is answered (the socket is closed from the test with `routeWebSocket`, since Chromium's offline mode leaves an open socket alone); ending the interview shows the scorecard and the replay. 6 tests, 3 repeats, all passing. Typecheck covers `e2e/` (`e2e/tsconfig.json`).
- [x] `P12.2` README: prerequisites table (which parts need an admin install, which need none), first-run steps, `.env` guide with every variable a user might change, optional voice and sandbox steps, tests, troubleshooting (port in use, CLI not signed in, slow first reply, sandbox down, voice down, connection lost, database). Project layout.
- [x] `P12.3` Presets in the configurator: "FAANG-style 45-min DSA" and "Staff-level HLD, 60 min" (`frontend/src/lib/presets.ts`). A preset fills the editable fields only; editing a field switches the selector back to Custom. Each preset is checked against the shared round schema in a unit test, and the offered presets follow the rounds the server has.
- [x] `P12.4` `npm run setup` (`scripts/setup.mjs`): checks Node 22+, creates `.env` from `.env.example` if missing, runs `npm install`, then reports what this machine can run: Claude and Cursor CLIs installed and signed in, Docker running, voice models and speech server. Only Node and npm can fail it; everything else is reported with the fix. `npm run setup -- --check` changes nothing. Tests: `npm run test:scripts`. No sudo, no brew.
- [x] `P12.5` Desktop launcher (`desktop/`), mirroring `claude-workbench/desktop`, with ports configurable **before** the first start. Electron 45 in its own `desktop/package.json` (not an npm workspace, so a normal `npm install` does not download it; `npm run desktop:install` does, plus the binary, because npm's install-script policy skips Electron's own download). `npm run desktop` builds the frontend and opens the app; `npm run desktop:build` packages an unpacked, ad-hoc signed `desktop/dist/mac-arm64/Interview Preparator.app` (electron-builder `--dir`; no installer, nothing under `/Applications`, no admin). Pieces: backend serves the built UI on its own port when `IP_FRONTEND_DIST` is set (`backend/src/api/frontendStatic.ts`: static files, client-route fallback to `index.html`, never for `/api` or `/ws`, Host guard unchanged); `desktop/main.mjs` finds Node 22+ through the login shell's PATH, spawns `node --import tsx src/server.ts` from the repo, waits for `/api/v1/health`, opens the window, stops its backend on quit; `desktop/lib/ports.mjs` reads defaults from `.env.example` then `.env` (no port is hard-coded in the launcher), validates range/distinct, probes the app port, saves to the user-data folder; ports screen (`desktop/renderer/`) opens on first run, on a clash, and from the menu (⌘,; saving restarts the backend, and a failed restart brings the previous ports back). The screen shows three ports (app, Piston, STT); the dev-server and TTS ports are never bound by the app and are moved aside automatically if one of the three takes their number. CLI counterpart: `npm run setup -- --ports` asks for all five and edits `.env` in place (comments kept). Microphone permission is granted for the app's own origin only. Navigation away from the app origin is blocked; external https links open in the browser. Decision: **not a standalone bundle** (unlike claude-workbench): better-sqlite3 and onnxruntime are built for the system Node, and rebuilding them for Electron's Node needs a toolchain and an ABI per Electron release; the launcher runs the checkout's backend with the system Node instead, so a packaged app remembers the repo path (`repo-root.json`, git-ignored). Tests: `backend/test/api/frontendStatic.test.ts` (8), `desktop/lib/ports.test.mjs` (13), more in `scripts/setup.test.mjs`, and `npm run e2e:desktop` (3 tests drive real Electron through `_electron`: first-run screen, duplicate port rejected, port held by another program rejected, good ports start the real backend and show the app, deep link falls back to the page, quit frees the port; second start skips the screen; the menu's Ports screen restarts the app on a new port and frees the old one). Verified: the packaged `.app` opens through `open` and quits cleanly. Not verified: the microphone prompt on real hardware; a second machine.

**Gate:** a new machine goes from clone to a working DSA interview by following only the README.
**Gate status: PASSED on a clean copy, not yet on a second machine.** The working tree was copied to a fresh folder (no `node_modules`, no `.env`, no database), then `npm run setup` and `npm run dev` ran there, with the ports and data folder given as shell variables (`IP_BACKEND_PORT`, `IP_FRONTEND_PORT`, `IP_DATA_DIR`) because the live instance holds the default ports. A DSA interview with default settings, started from the home page, got a real Claude opening reply in about 6 s. Not covered by that rehearsal: Run (the sandbox was not set up in the copy), voice, Cursor, and a machine that has never had Node or the CLIs.

- [x] `P12.6` Colour design tokens and switchable themes. Every colour in the UI is a CSS custom property (`--bg`, `--surface`, `--text`, `--muted`, `--border`, `--accent`, `--accent-text`, `--danger-*`, `--ok-*`, `--caution`, `--warn-*`, `--info-*`, `--bubble-you`, `--bubble-ai`, plus `--bg-image`/`--bg-size` for patterned backgrounds); `styles.css` holds no colour literal except `#fff` for the whiteboard PNG. **One file per theme** in `frontend/src/styles/themes/<id>.css`, scoped to `:root[data-theme='<id>']`; `main.tsx` loads the folder with `import.meta.glob`, so adding a theme is one CSS file plus one line in `frontend/src/theme/themes.ts`. Ten themes: Light, Dark, High contrast, Midnight, Synthwave, Sunset, Mint, Clean teal (after hellointerview.com), Refactor red (after refactoring.guru), Christmas (snowfall background). Choice is **System** (follows macOS light/dark live) by default, or any theme; stored in `localStorage['ip.theme']`; an inline script in `index.html` sets `data-theme` before first paint so there is no flash. Picker (`ThemePicker`) is in the Home and Report headers and the interview top bar. The code editor (Monaco theme built at runtime from the computed tokens), the whiteboard (Excalidraw `theme`) and Mermaid diagrams follow the active theme live. The desktop ports screen follows the macOS setting only (`prefers-color-scheme`) using the same Light/Dark values; `desktop/lib/theme.test.mjs` fails if they drift from the app's theme files. Reference: `claude-workbench` (token files plus a persisted theme store; we add System and the contract tests). Tests: `frontend/src/theme/themes.test.ts` (each file has exactly the token set, hex colours, every pair in `CONTRAST_PAIRS` reaches WCAG AA 4.5:1, registry and files match, styles.css uses only known tokens), `themeStore.test.ts`, `ThemePicker.test.tsx`, `editor/themeColors.test.ts`, live-theme tests in the three workspace tests, and `e2e/tests/themes.spec.ts` (picker repaints and survives reload, System follows the OS, first paint, Monaco and Excalidraw follow live, and a real-browser axe `color-contrast` check of Home, a DSA interview and its report in all ten themes). A real-browser run caught a contrast miss that the token pairs alone had not (editor keyword colour on the current-line highlight); the editor now highlights the line with `--bg`, which the pairs already cover.

---

## Phase 13 — Extensibility (PRD Phase 4)
**Deps:** Phase 12. Each item must work **without touching** the WebSocket, voice, or provider layers — that is the acceptance test for the architecture.

- [ ] `P13.1` `hrBlueprint.ts`: STAR/culture-framework config, resume + JD upload and parsing, behavioural rubric
- [ ] `P13.2` `hiringManagerBlueprint.ts`: past-project deep dive using the whiteboard + resume viewer
- [ ] `P13.3` `BaseSdkAiProvider` + `ConversationHydrator` (sliding window: compact diffs for old turns, full state for the last two)
- [ ] `P13.4` First API-key provider (Anthropic or OpenAI — decide when a key exists); encrypted key storage in settings, provider picker enabled
- [ ] `P13.5` Cloud STT/TTS adapters (Deepgram, Cartesia, ElevenLabs, or OpenAI) behind the existing interfaces
- [ ] `P13.6` Debugging and code-review rounds (buggy multi-file repo / PR diff viewer)
- [ ] `P13.7` AI problem generator (`problemSource: ai_generated`) with automatic reference-solution validation before use

**Gate:** adding a new round or a new provider touches only its own folder plus a registry entry.

---

## Milestones

| Milestone | Phases | Outcome |
|---|---|---|
| **M0 — Runs side by side** | 0–2 | Both servers start on `5001`/`5002`, DB and WebSocket in place |
| **M1 — Talking to the interviewer** | 3–5 | Real Claude/Cursor conversations in the browser, resumable |
| **M2 — MVP (PRD Phase 1)** | 6–7 | Full DSA interview with code + output awareness and a scorecard |
| **M3 — All three rounds (PRD Phase 2)** | 8–9 | LLD (expectation + concurrency modes) and HLD (whiteboard) |
| **M4 — Voice (PRD Phase 3)** | 10 | Push-to-talk and hands-free with barge-in |
| **M5 — Release candidate** | 11–12 | Hardened, tested, documented |
| **M6 — Extensible (PRD Phase 4)** | 13 | HR/HM rounds, API providers, cloud voice |

## Decisions to settle early (cheap now, costly later)

Spike status: **all five done** (Piston 4 works with Colima + Rosetta; its runtime versions are stale, see Decision 4). Measurements were taken on an Apple M3 Pro, 18 GB, arm64. Harness and raw JSON live under `/tmp/ip-spikes/` and are not part of the repo.

1. **STT engine (`P10.6`) — DECIDED: Moonshine `MEDIUM_STREAMING` as default; `whisper.cpp` `large-v3-turbo` as the accuracy fallback.** Bake-off on 8 synthetic CS-interview utterances (`say` voices, 20 CS-term checkpoints), 1 s padding after speech:

   | Engine | Mean WER | CS-term recall | Latency after speech end | Notes |
   |---|---|---|---|---|
   | Moonshine MEDIUM_STREAMING | **0.088** | **0.95** (19/20) | **~0.63 s** (built-in endpointing) | Streaming partials, on-device |
   | Moonshine SMALL_STREAMING | 0.131 | 0.85 | ~0.62 s | |
   | Moonshine BASE | 0.167 | 0.70 | ~0.66 s | |
   | Moonshine TINY_STREAMING | 0.196 | 0.65 | ~0.54 s | |
   | whisper.cpp `large-v3-turbo` (no prompt) | **0.069** | 0.95 | ~0.86 s inference, plus VAD hangover | Best WER; batch only |
   | whisper.cpp `large-v3-turbo` (glossary prompt) | 0.076 | 0.95 | ~0.86 s inference | Prompt did not help large |
   | whisper.cpp `base.en` (glossary prompt) | 0.093 | 0.95 | ~0.15 s inference, plus VAD hangover | Cheapest; needs external VAD |
   | whisper.cpp `base.en` (no prompt) | 0.111 | 0.90 | ~0.15 s inference, plus VAD hangover | |

   Caveats: 8 clips only, and synthetic TTS audio is cleaner than a real mic. Whisper latency excludes the VAD hangover that `P10.11` adds; Moonshine's figure already includes its own endpointing. Re-check with 30+ real recordings before `P10.6` is closed. Remaining CS-term misses are `dijkstra` (everywhere), `postgresql`, and `idempotency`.
2. **TTS hosting (`P10.9`) — DECIDED: in-process `kokoro-js` for v1 (no sidecar, `IP_TTS_URL` unused by default).** Kokoro-82M `q8` on CPU, Node 26: model load 0.4 s (warm), time-to-first-audio **1.12 s** for the first sentence, real-time factor **0.40**. The first chunk is 2.73 s of audio, so generation stays ahead of playback. Gotcha: transformers.js's in-process Hugging Face download stalled (HTTP/2 timeouts) on this network. Pre-fetch the model files or use a cached copy, and keep `IP_TTS_URL` for a Kokoro-FastAPI sidecar if the stall persists on other machines. Not measured: `fp32`/`fp16` quality, and whether a short `say`-style sample sounds acceptable to a human listener.
3. **`better-sqlite3` native build — DECIDED: Node 22 LTS or Node 26, `better-sqlite3@^13`.** Results: 13.2.0 loads and runs WAL/FK on Node 22 and Node 26. 13.2.0 segfaults on Node 20 (exit 139), so Node 20 is excluded. 12.4.1 has no prebuild for Node 26 and fails to compile (`v8::Object::GetPrototype` removed). Drizzle has no `node:sqlite` driver, so `better-sqlite3` stays. `P0.4` `engines` is now `>=22`.
4. **Piston sandbox (`P6.1`) — DECIDED: Piston via Docker on Colima with Rosetta; works end to end.** Docker Desktop cannot be installed (IT blocks `sudo` into `/Applications`), so the setup is Colima 0.10.3 + Docker CLI 29.x + Compose 5.8.1 via Homebrew. Three things were needed:
   - **Zscaler TLS:** the corporate proxy re-signs registry certificates. The Zscaler Root CA (already trusted on the Mac) was added to the Colima VM's CA store. Registries themselves are reachable.
   - **Rosetta:** Piston's image and runtime packages are x86_64. Under QEMU emulation, the `CLONE_NEWUSER` call that `isolate` needs fails with `EINVAL`. Colima was restarted with `--vz-rosetta --cpu 4 --memory 6` (previously 2 CPU / 2 GiB), and the call then succeeds.
   - **Image:** `ghcr.io/engineer-man/piston` needs a `/piston` volume and `--privileged`. Run it with `-p 127.0.0.1:5003:2000`, which matches `IP_PISTON_PORT`.

   Results with runtimes installed (`java 15.0.2`, `go 1.16.2`, `gcc 10.2.0`, `rust 1.68.2`), each with a hello-world, a `while(true)` killed at the 3 s limit, and a TCP connect to `1.1.1.1:443`:

   | Language | Hello | 3 s timeout | Network | Wall time (hello) |
   |---|---|---|---|---|
   | Java 15.0.2 | ok | SIGKILL | blocked | ~1.3 s |
   | C++ (gcc 10.2.0) | ok | SIGKILL | blocked | ~1.0 s |
   | Go 1.16.2 | ok | SIGKILL | blocked | ~0.7 s |
   | Rust 1.68.2 | ok | SIGKILL | blocked | ~1.6 s |

   **Custom runtime packages (`P6.2`) — built for Java 21, Go 1.27 and Rust 1.100; C++ still on gcc 10.2.** The Piston package index only offered Java 15, Go 1.16, gcc 10.2 and Rust ≤1.68, so the packages were built from the vendor tarballs (Temurin 21.0.13, Go 1.27.5, Rust 1.100.1, checksums verified). Each one ships `metadata.json`, `pkg-info.json`, `environment`, `run` and, for Rust, `compile`. They are served from a local index via `PISTON_REPO_URL`.

   Three problems came up while building them:
   - **File modes:** packages built on macOS were `750`, so the sandbox user could not execute `run`. Every file needs `a+rX` in the tarball.
   - **Go cold start:** each sandbox starts with an empty build cache, so `go run` compiled the standard library every time. That was about 10 s of CPU against a 3 s limit. A pre-warmed cache (98 MB, built at install time by `gowarm/warm.sh`) is copied into each sandbox, which brings hello-world to about 0.9 s wall time.
   - **File-size cap:** Piston's default `max_file_size` is 10 MB, and one Go cache object is 12.6 MB, so the cache copy failed. The container runs with `PISTON_MAX_FILE_SIZE=20000000`, a deliberate loosening that `P6.1` must document.

   Current results (default limits, 3 s run timeout):

   | Language | Hello | 3 s timeout | Network blocked |
   |---|---|---|---|
   | Java 21.0.13 | ok (~1.4 s) | SIGKILL | yes |
   | Go 1.27.5 | ok (~0.9 s) | SIGKILL | yes |
   | Rust 1.100.1 | ok (~1.0 s) | SIGKILL | yes |
   | C++ gcc 10.2.0 | ok (~0.9 s) | SIGKILL | yes |

   **C++ decision (v1):** keep gcc 10.2 with Piston's hard-coded `-std=c++17`, and document the limit in the UI. C++20 and newer library features are unavailable. A gcc 13 build against glibc 2.28 stays deferred. The per-run cost of copying the 98 MB Go cache was not measured separately; the ~0.9 s hello-world time includes it. Measure it, then decide whether to keep copying or move to a writable shared cache.

   Until this is accepted, `localSubprocessRunner` stays a candidate fallback, not a decided one.
5. **Cursor image input — DECIDED: works.** With `cursor-agent -p --mode ask --trust --workspace <dir>`, the agent read `.context/whiteboard-latest.png` and returned the red marker text (`MARKER-ZEBRA-7731`), all four box labels, and correctly reported that no direct Orders→Redis arrow exists. The agent used a tool call to open the image, so `P9.6` can rely on it. Keep the topology-text fallback for CLI versions where this breaks.
