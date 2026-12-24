import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {run, stop} from './relay-run.ts'

const PAGES_BRANCH = 'gh-pages'
const MANIFEST = 'manifest.json'

export function releaseGit(root: string) {
  async function git(...args: string[]) {
    return run(['git', ...args], {cwd: root, quiet: true})
  }

  function succeeds(...args: string[]) {
    return Bun.spawnSync(['git', ...args], {cwd: root}).success
  }

  async function remoteRef(ref: string) {
    const listed = await git('ls-remote', 'origin', ref)

    return /^[0-9a-f]+/.exec(listed)?.[0] ?? null
  }

  return {
    git,

    remoteTag: async (tag: string) => remoteRef(`refs/tags/${tag}`),

    hasLocalTag: (tag: string) =>
      succeeds('rev-parse', '--verify', '--quiet', `refs/tags/${tag}`),

    isAncestor: (commit: string, of: string) =>
      succeeds('merge-base', '--is-ancestor', commit, of),

    /** The commit must stay as reviewed, with nothing changed on top. */
    async requireUnchanged(commit: string) {
      const head = await git('rev-parse', 'HEAD')
      const changed = await git('status', '--porcelain')

      if (head !== commit || changed !== '') {
        stop([
          `This checkout isn’t a clean copy of ${commit}, so nothing was released. Commit or set aside your changes, and check that commit out.`,
          ...(changed === '' ? [] : [changed]),
        ])
      }
    },

    async manifestOnPagesBranch() {
      if ((await remoteRef(`refs/heads/${PAGES_BRANCH}`)) === null) return null

      await git('fetch', '--quiet', 'origin', PAGES_BRANCH)

      return succeeds('cat-file', '-e', `FETCH_HEAD:${MANIFEST}`)
        ? git('show', `FETCH_HEAD:${MANIFEST}`)
        : null
    },

    /** Commits onto the site's branch without checking it out. */
    async pushManifest(text: string, tag: string) {
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-pages-'))
      const env = {GIT_INDEX_FILE: path.join(scratch, 'index')}
      const parent = await remoteRef(`refs/heads/${PAGES_BRANCH}`)

      async function onPages(args: string[], input?: string) {
        return run(['git', ...args], {
          cwd: root,
          quiet: true,
          env,
          ...(input !== undefined && {input}),
        })
      }

      if (parent !== null) {
        await git('fetch', '--quiet', 'origin', PAGES_BRANCH)
        await onPages(['read-tree', parent])
      }

      const blob = await onPages(['hash-object', '-w', '--stdin'], text)

      await onPages([
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${blob},${MANIFEST}`,
      ])

      const commit = await onPages([
        'commit-tree',
        await onPages(['write-tree']),
        ...(parent === null ? [] : ['-p', parent]),
        '-m',
        `Release ${tag}`,
      ])

      fs.rmSync(scratch, {recursive: true})

      await git(
        'push',
        '--quiet',
        'origin',
        `${commit}:refs/heads/${PAGES_BRANCH}`
      )
    },
  }
}
