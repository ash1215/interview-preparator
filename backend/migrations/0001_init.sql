-- Initial schema (DESIGN §3.1). Timestamps are Unix epoch milliseconds; booleans are 0/1.
-- Round types and provider ids are unconstrained on purpose so new rounds/providers need no migration.

CREATE TABLE problems (
  id                   TEXT PRIMARY KEY,
  round_type           TEXT NOT NULL,
  slug                 TEXT NOT NULL UNIQUE,
  title                TEXT NOT NULL,
  difficulty           TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  topics_json          TEXT NOT NULL,
  prompt_markdown      TEXT NOT NULL,
  starter_files_json   TEXT NOT NULL,
  test_harness_json    TEXT,
  -- Never sent to the frontend; injected only into the AI system prompt.
  interviewer_guide_md TEXT NOT NULL
);

CREATE INDEX idx_problems_round_difficulty ON problems(round_type, difficulty);

CREATE TABLE interviews (
  id                  TEXT PRIMARY KEY,
  round_type          TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN
                        ('initializing', 'active', 'paused', 'evaluating', 'completed', 'abandoned')),
  problem_id          TEXT REFERENCES problems(id),
  custom_prompt       TEXT,
  config_json         TEXT NOT NULL,
  ai_provider_id      TEXT NOT NULL,
  ai_model            TEXT,
  provider_session_id TEXT NOT NULL,
  voice_config_json   TEXT NOT NULL,
  current_phase       TEXT NOT NULL,
  twist_injected      INTEGER NOT NULL DEFAULT 0 CHECK (twist_injected IN (0, 1)),
  elapsed_active_ms   INTEGER NOT NULL DEFAULT 0 CHECK (elapsed_active_ms >= 0),
  last_resumed_at     INTEGER,
  created_at          INTEGER NOT NULL,
  completed_at        INTEGER
);

CREATE INDEX idx_interviews_created_at ON interviews(created_at DESC);
CREATE INDEX idx_interviews_status ON interviews(status);

CREATE TABLE execution_runs (
  id                TEXT PRIMARY KEY,
  interview_id      TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  run_kind          TEXT NOT NULL CHECK (run_kind IN
                      ('custom_stdin', 'sample_tests', 'hidden_tests', 'concurrency_stress')),
  runner_id         TEXT NOT NULL,
  language          TEXT NOT NULL,
  verdict           TEXT NOT NULL,
  stdout            TEXT NOT NULL,
  stderr            TEXT NOT NULL,
  compile_output    TEXT,
  test_results_json TEXT,
  duration_ms       INTEGER NOT NULL CHECK (duration_ms >= 0),
  created_at        INTEGER NOT NULL
);

CREATE INDEX idx_execution_runs_interview ON execution_runs(interview_id, created_at DESC);

CREATE TABLE workspace_snapshots (
  id                       TEXT PRIMARY KEY,
  interview_id             TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  revision                 INTEGER NOT NULL CHECK (revision >= 0),
  files_json               TEXT NOT NULL,
  active_file_path         TEXT,
  cursor_line              INTEGER,
  uml_mermaid              TEXT,
  whiteboard_elements_json TEXT,
  whiteboard_scene_version INTEGER,
  whiteboard_topology_text TEXT,
  whiteboard_image_relpath TEXT,
  notes_json               TEXT,
  latest_execution_id      TEXT REFERENCES execution_runs(id) ON DELETE SET NULL,
  created_at               INTEGER NOT NULL,
  UNIQUE (interview_id, revision)
);

CREATE TABLE turns (
  id                     TEXT PRIMARY KEY,
  interview_id           TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  turn_index             INTEGER NOT NULL CHECK (turn_index >= 0),
  role                   TEXT NOT NULL CHECK (role IN ('interviewer', 'candidate', 'system')),
  input_mode             TEXT NOT NULL CHECK (input_mode IN ('text', 'voice', 'system')),
  content_text           TEXT NOT NULL,
  assembled_prompt_debug TEXT,
  snapshot_id            TEXT REFERENCES workspace_snapshots(id) ON DELETE SET NULL,
  interrupted            INTEGER NOT NULL DEFAULT 0 CHECK (interrupted IN (0, 1)),
  metrics_json           TEXT,
  created_at             INTEGER NOT NULL,
  UNIQUE (interview_id, turn_index)
);

CREATE TABLE evaluations (
  interview_id          TEXT PRIMARY KEY REFERENCES interviews(id) ON DELETE CASCADE,
  hire_signal           TEXT NOT NULL CHECK (hire_signal IN
                          ('strong_no_hire', 'no_hire', 'lean_no_hire', 'lean_hire', 'hire', 'strong_hire')),
  overall_score         INTEGER NOT NULL CHECK (overall_score BETWEEN 0 AND 100),
  executive_summary     TEXT NOT NULL,
  dimensions_json       TEXT NOT NULL,
  strengths_json        TEXT NOT NULL,
  improvements_json     TEXT NOT NULL,
  timeline_moments_json TEXT NOT NULL,
  reference_solution_md TEXT NOT NULL,
  created_at            INTEGER NOT NULL
);

CREATE TABLE app_settings (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
);
