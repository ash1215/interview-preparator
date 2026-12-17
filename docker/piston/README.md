# Piston code sandbox

The DSA and LLD rounds run the candidate's code in [Piston](https://github.com/engineer-man/piston),
an open-source sandbox (isolate, cgroups, namespaces) that runs as a Docker container. The backend
talks to it over HTTP (`IP_PISTON_URL`, default `http://127.0.0.1:5003`). Candidate code never runs
in the backend process. See DESIGN §8.1.

## Set it up

```bash
# 1. Once: build the Java, Go and Rust packages and the package index (~600 MB of downloads).
docker/piston/build-packages.sh        # writes to ~/ip-piston-pkgs (IP_PISTON_PKGS_DIR)

# 2. Start Piston and the tiny server that serves those packages.
docker compose -f docker/piston/docker-compose.yml up -d

# 3. Install the runtimes, warm the Go build cache, apply the script overrides.
docker/piston/install-runtimes.sh

# 4. Check the problem bank against the real sandbox.
npm run problems:check -w @ip/backend            # reference solutions
npm run problems:check -w @ip/backend -- --starters   # and every starter in every language
```

Steps 3 and 4 are safe to repeat. Run `apply-overrides.sh` again after any runtime install.

Docker on a Mac without Docker Desktop: Colima works (`colima start --vm-type vz --vz-rosetta`),
since Piston's images are `linux/amd64`. If a corporate proxy re-signs TLS, the proxy's root CA has
to be trusted inside the Colima VM too, or `docker pull` and the downloads in `build-packages.sh`
fail with certificate errors.

## Runtimes

| Language   | Package         | Notes                                         |
| ---------- | --------------- | --------------------------------------------- |
| Python     | 3.12.0          | upstream                                      |
| JavaScript | node 20.11.1    | upstream                                      |
| TypeScript | 5.0.3           | upstream, compiled with `tsc`, ES2022         |
| Java       | 21.0.13         | Temurin, built by `build-packages.sh`         |
| C++        | gcc 10.2.0      | upstream, C++17, `-O2`                        |
| Go         | 1.27.5          | built by `build-packages.sh`, warm std cache  |
| Rust       | 1.100.1         | built by `build-packages.sh`; no test harness |

Older runtimes Piston ships (Java 15, Go 1.16, Rust 1.68) may stay installed; the backend asks for
`version: "*"` and Piston picks the newest.

Rust has no test harness yet. A Rust workspace can be run as a plain program (Run), but not judged
against tests (DESIGN §8.1).

## Limits

The backend asks for what it needs (5 s run, 15 s compile, memory caps, 64 KB of output kept).
Piston's own limits are an upper bound on what a request may ask for, and they are set in
`docker-compose.yml`:

| Variable                                    | Value     | Why                                         |
| ------------------------------------------- | --------- | ------------------------------------------- |
| `PISTON_RUN_TIMEOUT` / `RUN_CPU_TIME`       | 15000 ms  | default 3000 is below what we ask           |
| `PISTON_COMPILE_TIMEOUT` / `COMPILE_CPU_TIME` | 30000 ms | Java and C++ compile slowly under emulation |
| `PISTON_OUTPUT_MAX_SIZE`                    | 1048576   | a flood is cut by Piston, then by us        |
| `PISTON_MAX_PROCESS_COUNT`                  | 256       | a fork bomb hits this wall                  |
| `PISTON_MAX_FILE_SIZE`                      | 20000000  | the largest test cases are big files        |
| `PISTON_DISABLE_NETWORKING`                 | true      | candidate code cannot reach the network     |

Piston's HTTP API refuses request bodies over 100 KB, which the largest hidden cases exceed. The
compose file patches that limit to 5 MB (`body_parser.json`) before starting Piston.

The port is bound to `127.0.0.1`: the sandbox has no authentication.

## Overrides

Piston's stock `compile` and `run` scripts append file extensions and compile only the first file,
which does not suit multi-file workspaces. `overrides/<language>/{compile,run}` replace them in the
installed packages (`apply-overrides.sh` copies them in). They compile every source file in the
directory and ignore the file list Piston passes. The harness that wraps the candidate's code is
built by the backend (`backend/src/execution/harness/`), not by these scripts.

## Files

| File                  | Purpose                                                          |
| --------------------- | ---------------------------------------------------------------- |
| `docker-compose.yml`  | Piston and the package server                                    |
| `build-packages.sh`   | builds the Java, Go and Rust packages and the index              |
| `install-runtimes.sh` | installs runtimes, warms the Go cache, applies overrides         |
| `apply-overrides.sh`  | replaces the `compile` and `run` scripts                         |
| `packages/`           | version pins, package templates, upstream index lines            |
| `overrides/`          | the replacement `compile` and `run` scripts                      |
