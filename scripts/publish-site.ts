import path from 'node:path'

import {run, step} from './relay-run.ts'
import {releaseGit} from './release-git.ts'

const root = path.resolve(import.meta.dirname, '..')

const repo = releaseGit(root)

step('Checking this checkout')

const commit = await repo.git('rev-parse', 'HEAD')

await repo.requireMerged(commit)

step('Building the site')

await run(['bun', 'install', '--frozen-lockfile'], {quiet: true})

await run(['bun', 'run', '--filter', '@uz/site', 'build'])

await repo.requireUnchanged(commit)

step('Publishing the site')

await repo.pushSite(path.join(root, 'site/dist'), commit)

console.log('\nhttps://unimatrixzero.dev shows it within a few minutes.')
