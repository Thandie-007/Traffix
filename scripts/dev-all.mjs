// Starts the TRAFFIX API, landing site, MONITOR and ENGINEER together: `npm run dev:all`.
// Output from each process is prefixed and coloured; Ctrl+C stops them all.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const isWindows = process.platform === 'win32'

// Prefer the project virtual environment; fall back to the Python on PATH.
const venvPython = resolve(root, '.venv', isWindows ? 'Scripts/python.exe' : 'bin/python')
const python = existsSync(venvPython) ? venvPython : isWindows ? 'python' : 'python3'

const services = [
  {
    name: 'api',
    color: 36,
    command: python,
    args: ['-m', 'uvicorn', 'backend.app.main:app', '--reload', '--reload-dir', 'backend', '--host', '127.0.0.1', '--port', '8000'],
  },
  { name: 'landing', color: 33, command: 'npm', args: ['run', 'dev', '--workspace', '@traffix/landing-web'] },
  { name: 'monitor', color: 32, command: 'npm', args: ['run', 'dev', '--workspace', '@traffix/monitor-web'] },
  { name: 'engineer', color: 35, command: 'npm', args: ['run', 'dev', '--workspace', '@traffix/engineer-web'] },
]

// `node scripts/dev-all.mjs api` starts only the named services.
const only = process.argv.slice(2)
const unknown = only.filter((name) => !services.some((service) => service.name === name))
if (unknown.length) {
  console.error(`Unknown service: ${unknown.join(', ')}. Choose from: ${services.map((service) => service.name).join(', ')}.`)
  process.exit(1)
}
const selected = only.length ? services.filter((service) => only.includes(service.name)) : services

const width = Math.max(...selected.map((service) => service.name.length))
const children = []
let stopping = false

function log(service, line) {
  const label = `\x1b[${service.color}m${service.name.padEnd(width)} |\x1b[0m`
  process.stdout.write(`${label} ${line}\n`)
}

function stopAll(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) {
    if (child.exitCode !== null) continue
    // npm and uvicorn start child processes of their own; stop the whole tree.
    // Synchronous, so the tree is gone before this script exits.
    if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    else child.kill('SIGTERM')
  }
  setTimeout(() => process.exit(code), 500)
}

if (!existsSync(venvPython)) {
  console.warn(`\x1b[33mNo .venv found; using "${python}" from PATH. See README › Run locally to create one.\x1b[0m`)
}

for (const service of selected) {
  // npm is a .cmd script on Windows, which needs a shell to run. The arguments
  // are fixed strings in this file, so joining them into one command is safe.
  const useShell = isWindows && service.command === 'npm'
  const options = { cwd: root, env: { ...process.env, FORCE_COLOR: '1' }, shell: useShell }
  const child = useShell
    ? spawn([service.command, ...service.args].join(' '), options)
    : spawn(service.command, service.args, options)
  children.push(child)
  for (const stream of [child.stdout, child.stderr]) {
    let buffer = ''
    stream.on('data', (chunk) => {
      buffer += chunk.toString()
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) log(service, line)
    })
  }
  child.on('error', (error) => {
    log(service, `could not start: ${error.message}`)
    stopAll(1)
  })
  child.on('exit', (code) => {
    if (stopping) return
    log(service, `exited with code ${code}. Stopping the other services.`)
    stopAll(code ?? 1)
  })
}

const urls = { api: 'API       http://localhost:8000/api/health', monitor: 'MONITOR   http://localhost:5173', engineer: 'ENGINEER  http://localhost:5174' }
console.log('\nTRAFFIX dev servers starting:')
for (const service of selected) console.log(`  ${urls[service.name]}`)
console.log('Press Ctrl+C to stop.\n')

process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))
