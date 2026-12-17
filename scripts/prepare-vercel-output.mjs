import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

// The landing site is the deployment root; each app is served under its own path.
const output = resolve('apps/landing-web/dist')
for (const [app, path] of [['monitor-web', 'monitor'], ['engineer-web', 'engineer']]) {
  const target = resolve(output, path)
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  cpSync(resolve('apps', app, 'dist'), target, { recursive: true })
}
