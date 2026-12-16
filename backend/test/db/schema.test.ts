// The SQL migrations create the database; the Drizzle schema describes it to TypeScript.
// This test fails if either side changes without the other.
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { is } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/client'
import * as schema from '../../src/db/schema'

const tables = (Object.values(schema) as unknown[]).filter((v): v is SQLiteTable =>
  is(v, SQLiteTable),
)

interface PragmaColumn {
  name: string
  notnull: number
  pk: number
}

describe('drizzle schema matches migrated database', () => {
  const handle = openDatabase({ file: ':memory:' })

  it('covers every application table', () => {
    const actual = (
      handle.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'",
        )
        .all() as { name: string }[]
    )
      .map((t) => t.name)
      .sort()
    expect(tables.map((t) => getTableConfig(t).name).sort()).toEqual(actual)
  })

  for (const table of tables) {
    const config = getTableConfig(table)

    it(`${config.name}: columns, nullability and foreign keys`, () => {
      const columns = handle.sqlite.pragma(`table_info(${config.name})`) as PragmaColumn[]
      expect(config.columns.map((c) => c.name).sort()).toEqual(columns.map((c) => c.name).sort())

      for (const column of config.columns) {
        const actual = columns.find((c) => c.name === column.name)
        if (!actual || column.primary) continue
        expect(Boolean(actual.notnull), `${config.name}.${column.name} NOT NULL`).toBe(
          column.notNull,
        )
      }

      const fks = handle.sqlite.pragma(`foreign_key_list(${config.name})`) as unknown[]
      expect(config.foreignKeys.length).toBe(fks.length)
    })
  }
})
