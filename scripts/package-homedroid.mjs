import { spawnSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version
const outDir = path.join(root, 'release')
const stageName = `paynote-homedroid-v${version}`
const stage = path.join(outDir, stageName)
const tarName = `${stageName}.tar.gz`
const tarPath = path.join(outDir, tarName)

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

function posixPath(p) {
  return p.split(path.sep).join('/')
}

function tarHeader(name, size, mtime) {
  const buf = Buffer.alloc(512, 0)
  buf.write(name.slice(0, 100), 0, 100, 'utf8')
  buf.write('0000644\0', 100, 8, 'utf8')
  buf.write('0000000\0', 108, 8, 'utf8')
  buf.write('0000000\0', 116, 8, 'utf8')
  buf.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8')
  buf.write(mtime.toString(8).padStart(11, '0') + '\0', 136, 12, 'utf8')
  buf.fill(0x20, 148, 156)
  buf.write('0', 156, 1, 'utf8')
  buf.write('ustar\0', 257, 6, 'utf8')
  buf.write('00', 263, 2, 'utf8')
  let sum = 0
  for (const byte of buf) sum += byte
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8')
  return buf
}

function collectFiles(dir, prefix = '') {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...collectFiles(full, rel))
    else if (entry.isFile()) out.push([rel, full])
  }
  return out
}

function deterministicTarGz(files) {
  const chunks = []
  for (const [name, full] of files) {
    const data = readFileSync(full)
    chunks.push(tarHeader(name, data.length, 0))
    chunks.push(data)
    const pad = (512 - (data.length % 512)) % 512
    if (pad) chunks.push(Buffer.alloc(pad))
  }
  chunks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(chunks), { mtime: 0, level: 9 })
}

run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build:full'])

rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })
for (const item of ['dist', 'server', 'scripts', 'package.json', 'package-lock.json', 'README.md', 'LICENSE', 'CHANGELOG.md']) {
  const src = path.join(root, item)
  if (existsSync(src)) cpSync(src, path.join(stage, item), { recursive: true })
}
writeFileSync(path.join(stage, 'BUILD_INFO.json'), JSON.stringify({ name: pkg.name, version, target: 'homedroid' }, null, 2) + '\n')

const files = collectFiles(stage).map(([rel, full]) => [`${stageName}/${rel}`, full])
const bytes = deterministicTarGz(files)
if (existsSync(tarPath)) rmSync(tarPath)
writeFileSync(tarPath, bytes)
const hash = createHash('sha256').update(bytes).digest('hex')
writeFileSync(tarPath + '.sha256', `${hash}  ${tarName}\n`)
console.log(`\nPayNote Homedroid bundle: ${tarPath}`)
console.log(`Size: ${bytes.length} bytes`)
console.log(`SHA256: ${hash}`)
