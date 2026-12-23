import {run, stop} from './relay-run.ts'
import {releaseGit} from './release-git.ts'
import {keptReleases} from './release-kept.ts'

export const BUNDLE_ASSET = 'unimatrix-zero.asar'

export interface ReleaseConfig {
  root: string
  /** Where this machine keeps every release's build output and source maps. */
  kept: string
  manifestUrl: string
  publicKey: string
  generation: number
  minShell: number
  installersFolder: string
  commands: {
    buildBundle: (version: string, out: string, maps: string) => string[]
    prepareInstallers: string[][]
    buildInstallers: (builtIn: string) => string[]
    liveTests: (bundle: string) => string[]
  }
}

export type Target = {kind: 'bundle'; version: string} | {kind: 'shell'}

export function sameHashes(
  a: Record<string, string>,
  b: Record<string, string>
) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([name, hash]) => b[name] === hash)
  )
}

export function releaseContext(config: ReleaseConfig) {
  const {root} = config

  return {
    config,
    repo: releaseGit(root),
    kept: keptReleases(config.kept),

    gh: async (args: string[], input?: string) =>
      run(['gh', ...args], {
        cwd: root,
        quiet: true,
        ...(input !== undefined && {input}),
      }),

    /** Straight to the terminal, so a pager and progress lines work. */
    show(command: string[]) {
      const shown = Bun.spawnSync(command, {
        cwd: root,
        stdio: ['inherit', 'inherit', 'inherit'],
      })

      if (!shown.success) stop([`${command.join(' ')} failed.`])
    },
  }
}

export type Context = ReturnType<typeof releaseContext>
