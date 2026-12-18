# interview-preparator

An AI interviewer for software engineering interview practice: DSA, low-level design and high-level design rounds, with a scorecard and a replay at the end. The interviewer is one of your own AI CLIs (Claude Code or Cursor Agent), so no API key is stored in the app.

## Requirements

| What | Needed for | Admin install? |
|---|---|---|
| **Node.js 22 or newer**, with npm | Everything | No |
| **Claude Code** (`claude`), signed in | The interviewer (one of the two CLIs is enough) | No |
| **Cursor Agent** (`cursor-agent`), signed in | The interviewer (alternative to Claude) | No |
| **Docker**, or **Colima** | Running candidate code in the DSA and LLD rounds | Colima: no. Docker Desktop: yes |
| **whisper.cpp** and voice models | Speaking instead of typing (optional) | No |

Without Docker, the Run buttons fail; everything else works. Without voice, typing works and voice reports that it is unavailable.

## First run

```sh
git clone <repo-url> interview-preparator
cd interview-preparator
npm run setup
npm run dev
```

`npm run setup` checks Node, creates `.env` from `.env.example`, installs the packages, and tells you what this machine can run (which CLIs are signed in, whether Docker is up, whether voice is set up). It is safe to re-run. To only look, without installing anything:

```sh
npm run setup -- --check
```

Then open **http://127.0.0.1:5002** (the frontend port; see `.env`). On the home page, pick a round, a preset if you like, and **Start interview**.

If you only need the interviewer, nothing else is required. The steps below are optional.

## Configuration: `.env`

`.env` is read from the repository root, and it is git-ignored. Values in your shell win over `.env`. The defaults in `.env.example` work as they are; change them only when a port is taken or a tool lives somewhere unusual.

| Variable | Default | What it does |
|---|---|---|
| `IP_BIND_HOST` | `127.0.0.1` | Address the servers listen on. Keep it on loopback: the AI CLIs and the code runner sit behind these ports. |
| `IP_BACKEND_PORT` | `5001` | REST and WebSocket API |
| `IP_FRONTEND_PORT` | `5002` | The web app: open this in the browser |
| `IP_PISTON_PORT` | `5003` | Code sandbox (Docker) |
| `IP_STT_PORT` | `5004` | Speech-to-text server (whisper.cpp) |
| `IP_CODE_RUNNER` | `piston` | `piston` runs candidate code in the Docker sandbox. `local` runs it on your machine with your permissions, which is not isolated. Use it only without Docker. |
| `IP_CLAUDE_BIN`, `IP_CURSOR_AGENT_BIN` | `claude`, `cursor-agent` | Path to a CLI if it is not on your `PATH` |
| `IP_DATA_DIR` | `~/.interview-preparator` | Database, workspaces and voice models |
| `LOG_LEVEL` | `info` | `debug` for more detail in the terminal |

Ports must be different from each other. The backend refuses to start if two services share a port, and it names the variable to change.

To set the ports before the first start without editing the file, run `npm run setup -- --ports`. It asks for each port (Enter keeps the current value), checks that they are in range and different, and writes them to `.env`. The desktop app has its own ports screen, described next.

## Optional: desktop app

A native window around the same app, with a **ports screen before the first start**. It needs nothing beyond what `npm run dev` needs, and no admin rights: Electron is installed into `desktop/node_modules`, and the app is never copied into `/Applications`.

```sh
npm run desktop:install   # once: installs Electron into desktop/ and downloads its binary (~100 MB)
npm run desktop           # builds the frontend, then opens the app
```

The first time, a **Ports and services** window opens before anything starts. It is filled in from `.env.example` and `.env`, so it shows the ports you already configured. Change the app port, the code sandbox port or the speech-to-text port, then **Save and start**. It refuses a port that is out of range, shared between two services, or already held by another program. The app starts only its own server: the code sandbox and speech-to-text are separate programs, so their numbers tell the app where to find them and do not move them. Under each of those two fields the screen says whether anything is listening on that port. If you change one, start that program on the same port (for the sandbox, set `IP_PISTON_PORT` in `.env` before starting its container). The choice is saved on this computer and passed to the backend as `IP_*` variables, which beat `.env`. Later starts go straight to the app; **Ports and services…** (⌘,) in the app menu reopens the screen, and saving restarts the app on the new ports.

The app serves the built UI from the backend port itself, so it does not use the frontend port, and it can run while `npm run dev` is running as long as the app port differs (the screen tells you if it does not). Quitting the window stops the backend it started.

To get a double-clickable app instead of `npm run desktop`:

```sh
npm run desktop:build     # writes desktop/dist/mac-arm64/Interview Preparator.app (ad-hoc signed)
```

Move it wherever you like in your own folders. It is a launcher for this checkout, not a standalone bundle: it remembers where the repo is and starts the backend from there with your Node, because the backend's native modules are built for that Node. If you move or delete the repo, build the app again. It needs Node 22+ on your login shell's `PATH`. The backend log is at `~/Library/Logs/Interview Preparator/backend.log` (menu: **Show backend log**).

Voice in the desktop app asks for microphone access on first use. That prompt is wired up but not checked on real hardware yet.

## Themes

The theme picker (top right on Home and the report, in the interview top bar) offers **System** (the default; follows macOS light/dark), Light, Dark, High contrast, Midnight, Synthwave, Sunset, Mint, Clean teal, Refactor red and Christmas. The choice is remembered in the browser. The code editor, whiteboard and diagrams follow it. The desktop ports screen follows the macOS setting only.

To add a theme: copy `frontend/src/styles/themes/dark.css` to `<id>.css`, change the selector to `:root[data-theme='<id>']` and the colours, then add one line to `THEMES` in `frontend/src/theme/themes.ts`. `npm test` checks that the file defines every token and that text stays readable (WCAG AA) on every background it is drawn on.

## Optional: voice

Voice needs three local models and a speech-to-text server. Nothing is fetched at runtime.

1. Download the models into `~/.interview-preparator/models`. No sudo:

   ```sh
   scripts/setup-voice.sh          # add --check to only report what is present
   ```

2. Install the speech-to-text server:

   ```sh
   brew install whisper-cpp
   ```

3. Start it in its own terminal, and leave it running:

   ```sh
   whisper-server -m ~/.interview-preparator/models/whisper/ggml-base.en.bin --port 5004
   ```

In push-to-talk mode, hold **Alt+Shift+M** to talk from anywhere on the page (the editor and the whiteboard included), and release to send.

## Optional: running DSA and LLD code

Candidate code runs in a Piston sandbox, which needs Docker. Follow [`docker/piston/README.md`](docker/piston/README.md). It builds the language packages (about 600 MB of downloads), starts the containers, and installs the runtimes.

Docker Desktop requires an admin install. If you can't do that, Colima provides Docker without it:

```sh
brew install colima docker docker-compose
colima start --vm-type vz --vz-rosetta
```

To run candidate code directly on the host instead, set `IP_CODE_RUNNER=local`. That path is not isolated: the code runs with your own permissions.

## Tests

```sh
npm test                 # unit and integration tests for all workspaces
npm run test:scripts     # tests for the setup script, the desktop launcher's port logic and its theme sync
npm run lint             # ESLint and Prettier
npm run typecheck
```

The browser suite (Playwright) starts its own stack on ports 5101 and 5102, so it runs next to a live instance. It uses scripted AI interviewers and a fake code runner, so it needs no CLI login and no Docker:

```sh
npm run e2e:install      # once: downloads Chromium into ~/Library/Caches/ms-playwright (no admin)
npm run e2e
```

The desktop launcher has its own suite, which drives the real Electron app (ports screen, rejected ports, start, restart with saved ports). It needs `npm run desktop:install` and a built frontend, and starts the real backend on free ports with a scratch data folder:

```sh
npm run build -w @ip/frontend
npm run e2e:desktop
```

With Piston running, the sandbox-abuse tests (fork bomb, memory bomb, endless output, no network, no host files) can be run against it:

```sh
IP_TEST_PISTON_URL=http://127.0.0.1:5003 npm test -w @ip/backend -- sandboxAbuse
```

## Troubleshooting

**`npm run dev` says a port is already in use.** Another program holds it. The message names the variable. Set it in `.env` (for example `IP_BACKEND_PORT=5011`, or run `npm run setup -- --ports`) and restart. The backend checks the port before it starts, so a tool that listens on all addresses (on macOS, a conflict that a plain bind does not report) is caught too.

**The interviewer does not appear in the list, or Start is disabled.** The AI CLI is not installed or not signed in. Run `npm run setup -- --check` to see which. Sign in with `claude auth login` or `cursor-agent login`, then reload the page.

**The first reply is slow.** The CLI takes a while to start a session. Wait for the reply before reloading; a reload resumes the conversation from where it was.

**Run says the sandbox is unavailable.** Docker is not running, or the Piston containers are not up. Start Colima or Docker Desktop and follow `docker/piston/README.md`. To run code without Docker, set `IP_CODE_RUNNER=local` (not isolated).

**Voice says speech recognition is unavailable.** `whisper-server` is not running on `IP_STT_PORT`, or the model is missing. Run `scripts/setup-voice.sh --check`. Typing still works.

**The app says the connection was lost.** It reconnects by itself and keeps what you typed. If the banner says the server closed the connection, go back to the list and open the interview again.

**The app cannot open its database.** Check `IP_DATA_DIR` in `.env`. The folder must exist or be creatable, and be writable.

## Project layout

- `backend/`: Express REST, WebSocket hub, interview orchestrator, AI providers, code runner, voice.
- `frontend/`: React app (Vite), Monaco editor, Excalidraw whiteboard, report and replay.
- `shared/`: schemas and types used by both sides.
- `e2e/`: Playwright suite and its scripted backend.
- `desktop/`: the optional Electron launcher (`main.mjs`, ports screen in `renderer/`, port logic in `lib/`). Its own `package.json`: nothing here installs with `npm install` at the root.
- `scripts/`: `setup.mjs` (first run) and `setup-voice.sh` (voice models).
- `PRD.md`, `DESIGN.md`, `PLAN.md`: what, how, and progress.
