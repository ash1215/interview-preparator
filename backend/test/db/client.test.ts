import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DB_FILENAME,
  MIGRATIONS_DIR,
  MigrationError,
  openDatabase,
  runMigrations,
} from '../../src/db/client'
import Database from 'better-sqlite3'

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'ip-db-'))
})
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('openDatabase', () => {
  it('creates the data dir and file with WAL, foreign keys and busy timeout', () => {
    const dataDir = path.join(tmp, 'nested', 'data')
    const handle = openDatabase({ dataDir })
    try {
      expect(handle.location).toBe(path.join(dataDir, DB_FILENAME))
      expect(statSync(handle.location).isFile()).toBe(true)
      expect(statSync(dataDir).mode & 0o777).toBe(0o700)

      const { sqlite } = handle
      expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal')
      expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
      expect(sqlite.pragma('busy_timeout', { simple: true })).toBe(5000)
      expect(sqlite.pragma('synchronous', { simple: true })).toBe(1) // NORMAL
    } finally {
      handle.close()
    }
  })

  it('is idempotent: reopening applies no migrations and keeps data', () => {
    const first = openDatabase({ dataDir: tmp })
    first.sqlite
      .prepare(`INSERT INTO app_settings (id, settings_json, updated_at) VALUES (1, '{"a":1}', 1)`)
      .run()
    first.close()

    const second = openDatabase({ dataDir: tmp })
    try {
      expect(runMigrations(second.sqlite)).toEqual([])
      const row = second.sqlite.prepare('SELECT settings_json FROM app_settings').get() as {
        settings_json: string
      }
      expect(row.settings_json).toBe('{"a":1}')
    } finally {
      second.close()
    }
  })

  it('requires dataDir or file', () => {
    expect(() => openDatabase({})).toThrow(/dataDir/)
  })

  it('works in memory', () => {
    const handle = openDatabase({ file: ':memory:' })
    expect(handle.sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
    handle.close()
    expect(handle.sqlite.open).toBe(false)
  })
})

describe('runMigrations', () => {
  function migrationsDir(files: Record<string, string>): string {
    const dir = path.join(tmp, 'migrations')
    mkdirSync(dir)
    for (const [name, sql] of Object.entries(files)) writeFileSync(path.join(dir, name), sql)
    return dir
  }

  it('applies pending files in order and records them', () => {
    const dir = migrationsDir({
      '0002_b.sql': 'CREATE TABLE b (id INTEGER PRIMARY KEY);',
      '0001_a.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY);',
      'notes.txt': 'ignored',
    })
    const sqlite = new Database(':memory:')
    expect(runMigrations(sqlite, dir)).toEqual(['0001_a.sql', '0002_b.sql'])
    expect(runMigrations(sqlite, dir)).toEqual([])
    sqlite.close()
  })

  it('rolls back a failing migration and leaves it unrecorded', () => {
    const dir = migrationsDir({
      '0001_bad.sql': 'CREATE TABLE ok_table (id INTEGER); CREATE TABLE ok_table (id INTEGER);',
    })
    const sqlite = new Database(':memory:')
    expect(() => runMigrations(sqlite, dir)).toThrow()
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'ok_table'").all()
    expect(tables).toEqual([])
    expect(sqlite.prepare('SELECT count(*) AS n FROM _migrations').get()).toEqual({ n: 0 })
    sqlite.close()
  })

  it('refuses to run when an applied migration was edited', () => {
    const dir = migrationsDir({ '0001_a.sql': 'CREATE TABLE a (id INTEGER);' })
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, dir)
    writeFileSync(path.join(dir, '0001_a.sql'), 'CREATE TABLE a (id INTEGER, extra TEXT);')
    expect(() => runMigrations(sqlite, dir)).toThrow(MigrationError)
    sqlite.close()
  })

  it('ships at least the initial migration', () => {
    const sqlite = new Database(':memory:')
    expect(runMigrations(sqlite, MIGRATIONS_DIR)).toContain('0001_init.sql')
    sqlite.close()
  })
})
