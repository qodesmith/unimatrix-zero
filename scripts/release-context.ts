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

  /** Straight to the terminal, so a pager and progress lines work. */
  function inTerminal(command: string[]) {
    return Bun.spawnSync(command, {
      cwd: root,
      stdio: ['inherit', 'inherit', 'inherit'],
    })
  }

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

    show(command: string[]) {
      if (!inTerminal(command).success) stop([`${command.join(' ')} failed.`])
    },

    /** Quitting the pager early kills what feeds it with SIGPIPE. */
    page(command: string[]) {
      const {success, signalCode} = inTerminal(command)

      if (!success && signalCode !== 'SIGPIPE') {
        stop([`${command.join(' ')} failed.`])
      }
    },
  }
}

export type Context = ReturnType<typeof releaseContext>
