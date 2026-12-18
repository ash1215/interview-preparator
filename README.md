# interview-preparator
AI tool to help with software engineering interview preparation

## Setup

### Required

1. **Node.js 22 or newer** (see `engines` in `package.json`), with npm.
2. **Clone and install dependencies:**

   ```sh
   git clone <repo-url> interview-preparator
   cd interview-preparator
   npm install
   ```

3. **An AI CLI, logged in.** Use Claude Code (`claude`) or Cursor Agent (`cursor-agent`). The interviewer runs through one of them. Point the app at a different binary with `IP_CLAUDE_BIN` or `IP_CURSOR_AGENT_BIN`.
4. **Start the app:**

   ```sh
   npm run dev
   ```

   Open http://127.0.0.1:5002. The backend listens on port 5001.

The defaults in `.env.example` work as they are. To change ports or paths, copy it: `cp .env.example .env`.

### Optional: voice

Voice needs three local models and a speech-to-text server. Nothing is fetched at runtime.

1. Download the models into `~/.interview-preparator/models`. This needs no sudo:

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

Without the speech-to-text server, typing still works. Voice reports that speech recognition is unavailable.

In push-to-talk mode, hold **Alt+Shift+M** to talk from anywhere on the page (the editor and the whiteboard included), and release to send.

### Optional: running DSA and LLD code

Candidate code runs in a Piston sandbox, which needs Docker. Without it, the Run button fails in the DSA and LLD rounds. Follow [`docker/piston/README.md`](docker/piston/README.md). It builds the language packages (about 600 MB of downloads), starts the containers, and installs the runtimes.

Docker Desktop requires an admin install. If you can't do that, Colima provides Docker without it:

```sh
brew install colima docker docker-compose
colima start --vm-type vz --vz-rosetta
```

To run candidate code directly on the host instead, set `IP_CODE_RUNNER=local`. That path is not isolated: the code runs with your own permissions.

With Piston running, the sandbox-abuse tests (fork bomb, memory bomb, endless output, no network, no host files) can be run against it:

```sh
IP_TEST_PISTON_URL=http://127.0.0.1:5003 npm test -w @ip/backend -- sandboxAbuse
```
