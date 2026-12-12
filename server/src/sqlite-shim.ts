import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

type Bind = unknown[] | Record<string, unknown> | undefined

export class SqliteShim {
  private readonly db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.db = db
  }

  exec(sql: string, bind?: { bind?: Bind } | Bind): void {
    const params = normalizeBind(bind)
    if (params === undefined) {
      this.db.exec(sql)
      return
    }
    this.db.prepare(sql).run(...toArgs(params))
  }

  selectValue(sql: string, bind?: Bind): unknown {
    const row = this.db.prepare(sql).get(...toArgs(normalizeBind(bind))) as
      | Record<string, unknown>
      | undefined
    if (!row) return undefined
    const keys = Object.keys(row)
    return keys.length > 0 ? row[keys[0] as string] : undefined
  }

  selectObject(sql: string, bind?: Bind): Record<string, unknown> | undefined {
    const row = this.db.prepare(sql).get(...toArgs(normalizeBind(bind))) as
      | Record<string, unknown>
      | undefined
    return row ?? undefined
  }

  selectObjects(sql: string, bind?: Bind): Array<Record<string, unknown>> {
    return this.db.prepare(sql).all(...toArgs(normalizeBind(bind))) as Array<
      Record<string, unknown>
    >
  }

  transaction<T>(mode: 'IMMEDIATE' | 'DEFERRED' | 'EXCLUSIVE', fn: () => T): T {
    this.exec(`BEGIN ${mode}`)
    try {
      const result = fn()
      this.exec('COMMIT')
      return result
    } catch (error) {
      this.exec('ROLLBACK')
      throw error
    }
  }
}

function normalizeBind(bind?: { bind?: Bind } | Bind): Bind {
  if (bind && typeof bind === 'object' && 'bind' in bind && !Array.isArray(bind)) {
    return (bind as { bind?: Bind }).bind
  }
  return bind as Bind
}

function toArgs(bind: Bind): SQLInputValue[] {
  if (bind === undefined) return []
  if (Array.isArray(bind)) return bind as SQLInputValue[]
  return [bind as unknown as SQLInputValue]
}
