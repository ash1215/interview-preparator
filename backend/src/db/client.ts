// SQLite connection, pragmas and migrations (DESIGN §3).
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'

export const DB_FILENAME = 'data.db'
export const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../migrations',
)

export type AppDb = BetterSQLite3Database<typeof schema>

export interface DatabaseHandle {
  sqlite: Database.Database
  db: AppDb
  /** Absolute file path, or `:memory:`. */
  location: string
  close(): void
}

export interface OpenDatabaseOptions {
  /** Directory that holds `data.db` (created with mode 0700 if missing). */
  dataDir?: string
  /** `:memory:` or an absolute path. Overrides `dataDir`; used by tests. */
  file?: string
  /** Defaults to the bundled `backend/migrations`. */
  migrationsDir?: string
  /** Set `false` to open without migrating. */
  migrate?: boolean
}

/**
 * Opens (creating if needed) the database, applies pragmas and runs pending migrations.
 * Safe to call on every boot: already-applied migrations are skipped.
 */
export function openDatabase(options: OpenDatabaseOptions): DatabaseHandle {
  let location: string
  if (options.file !== undefined) {
    location = options.file
  } else if (options.dataDir !== undefined) {
    mkdirSync(options.dataDir, { recursive: true, mode: 0o700 })
    location = path.join(options.dataDir, DB_FILENAME)
  } else {
    throw new Error('openDatabase requires `dataDir` or `file`')
  }

  const sqlite = new Database(location)
  try {
    applyPragmas(sqlite)
    if (options.migrate !== false) {
      runMigrations(sqlite, options.migrationsDir ?? MIGRATIONS_DIR)
    }
  } catch (err) {
    sqlite.close()
    throw err
  }

  return {
    sqlite,
    db: drizzle(sqlite, { schema }),
    location,
    close: () => {
      if (sqlite.open) sqlite.close()
    },
  }
}

function applyPragmas(sqlite: Database.Database): void {
  // WAL is a no-op for :memory: (SQLite reports "memory"), which is fine for tests.
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('synchronous = NORMAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MigrationError'
  }
}

interface MigrationFile {
  name: string
  sql: string
  checksum: string
}

function loadMigrationFiles(dir: string): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((name) => {
      const sql = readFileSync(path.join(dir, name), 'utf8')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    })
}

/**
 * Applies `NNNN_name.sql` files in order, each in its own transaction, and records them in
 * `_migrations`. An already-applied file whose content changed is an error: edit by adding a
 * new migration instead.
 */
export function runMigrations(sqlite: Database.Database, dir: string = MIGRATIONS_DIR): string[] {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name       TEXT PRIMARY KEY,
    checksum   TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`)

  const applied = new Map(
    (
      sqlite.prepare('SELECT name, checksum FROM _migrations').all() as {
        name: string
        checksum: string
      }[]
    ).map((row) => [row.name, row.checksum]),
  )

  const ran: string[] = []
  for (const file of loadMigrationFiles(dir)) {
    const priorChecksum = applied.get(file.name)
    if (priorChecksum !== undefined) {
      if (priorChecksum !== file.checksum) {
        throw new MigrationError(
          `Migration ${file.name} was modified after it was applied. Add a new migration instead.`,
        )
      }
      continue
    }
    sqlite.transaction(() => {
      sqlite.exec(file.sql)
      sqlite
        .prepare('INSERT INTO _migrations (name, checksum, applied_at) VALUES (?, ?, ?)')
        .run(file.name, file.checksum, Date.now())
    })()
    ran.push(file.name)
  }
  return ran
}
