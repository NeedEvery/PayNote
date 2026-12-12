const SQLITE_MAGIC = 'SQLite format 3\0'

export function isSqliteDatabase(bytes: Uint8Array): boolean {
  if (bytes.length < SQLITE_MAGIC.length) {
    return false
  }

  for (let index = 0; index < SQLITE_MAGIC.length; index += 1) {
    if (bytes[index] !== SQLITE_MAGIC.charCodeAt(index)) {
      return false
    }
  }

  return true
}
