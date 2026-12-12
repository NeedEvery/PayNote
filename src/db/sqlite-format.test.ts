import { describe, expect, it } from '@guchho/test'

import { isSqliteDatabase } from './sqlite-format.ts'

function bytesFor(text: string): Uint8Array {
  return new Uint8Array([...text].map((char) => char.charCodeAt(0)))
}

describe('isSqliteDatabase', () => {
  it('accepts a buffer with the SQLite file header', () => {
    const header = bytesFor('SQLite format 3\0')
    expect(isSqliteDatabase(header)).toBe(true)
    expect(isSqliteDatabase(new Uint8Array([...header, 1, 2, 3]))).toBe(true)
  })

  it('rejects encrypted or random data', () => {
    expect(isSqliteDatabase(new Uint8Array([9, 8, 7, 6]))).toBe(false)
    expect(isSqliteDatabase(bytesFor('not a sqlite database'))).toBe(false)
  })

  it('rejects buffers shorter than the header', () => {
    expect(isSqliteDatabase(new Uint8Array(0))).toBe(false)
    expect(isSqliteDatabase(bytesFor('SQLite'))).toBe(false)
  })
})
