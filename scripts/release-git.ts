import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {run, stop} from './relay-run.ts'

const PAGES_BRANCH = 'gh-pages'
const MANIFEST = 'manifest.json'

interface PagesIndex {
  parent: string | null
  onPages: (args: string[], input?: string) => Promise<string>
}

function stageManifest(blob: string) {
  return ['update-index', '--add', '--cacheinfo', `100644,${blob},${MANIFEST}`]
}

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

  /** The push isn't forced, so it fails if a release got there first. */
  async function commitToPages(
    message: string,
    fill: (pages: PagesIndex) => Promise<void>
  ) {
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
    }

    await fill({parent, onPages})

    const commit = await onPages([
      'commit-tree',
      await onPages(['write-tree']),
      ...(parent === null ? [] : ['-p', parent]),
      '-m',
      message,
    ])

    fs.rmSync(scratch, {recursive: true})

    await git(
      'push',
      '--quiet',
      'origin',
      `${commit}:refs/heads/${PAGES_BRANCH}`
    )
  }

  async function requireUnchanged(commit: string) {
    const head = await git('rev-parse', 'HEAD')
    const changed = await git('status', '--porcelain')

    if (head !== commit || changed !== '') {
      stop([
        `This checkout isn’t a clean copy of ${commit}, so nothing was published. Commit or set aside your changes, and check that commit out.`,
        ...(changed === '' ? [] : [changed]),
      ])
    }
  }

  function isAncestor(commit: string, of: string) {
    return succeeds('merge-base', '--is-ancestor', commit, of)
  }

  function requireAncestor(baseline: string, commit: string) {
    if (!isAncestor(baseline, commit)) {
      stop([
        `The last bundle’s commit ${baseline} isn’t in this history, so there is nothing to compare with.`,
      ])
    }
  }

  return {
    git,
    requireUnchanged,
    requireAncestor,

    async requireMerged(commit: string) {
      await requireUnchanged(commit)
      await git('fetch', '--quiet', 'origin', 'main')

      if (!isAncestor(commit, 'FETCH_HEAD')) {
        stop([`${commit} isn’t on origin/main. Only merged code is published.`])
      }
    },

    remoteTag: async (tag: string) => remoteRef(`refs/tags/${tag}`),

    hasLocalTag: (tag: string) =>
      succeeds('rev-parse', '--verify', '--quiet', `refs/tags/${tag}`),

    async manifestOnPagesBranch() {
      if ((await remoteRef(`refs/heads/${PAGES_BRANCH}`)) === null) return null

      await git('fetch', '--quiet', 'origin', PAGES_BRANCH)

      return succeeds('cat-file', '-e', `FETCH_HEAD:${MANIFEST}`)
        ? git('show', `FETCH_HEAD:${MANIFEST}`)
        : null
    },

    async pushManifest(text: string, tag: string) {
      await commitToPages(`Release ${tag}`, async ({parent, onPages}) => {
        if (parent !== null) await onPages(['read-tree', parent])

        const blob = await onPages(['hash-object', '-w', '--stdin'], text)

        await onPages(stageManifest(blob))
      })
    },

    async pushSite(folder: string, commit: string) {
      if (fs.existsSync(path.join(folder, MANIFEST))) {
        stop([
          `${folder} holds a ${MANIFEST}, and only a release may write that. Delete it, then try again.`,
        ])
      }

      await commitToPages(`Site from ${commit}`, async ({parent, onPages}) => {
        await onPages(['--work-tree', folder, 'add', '--all', '--force', ':/'])

        if (
          parent !== null &&
          succeeds('cat-file', '-e', `${parent}:${MANIFEST}`)
        ) {
          await onPages(
            stageManifest(await onPages(['rev-parse', `${parent}:${MANIFEST}`]))
          )
        }
      })
    },
  }
}
