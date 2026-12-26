import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')

const relayFolder = path.join(root, 'shared/relay')

export const relayConfigPath = path.join(relayFolder, 'wrangler.jsonc')

export const deployFolder = path.join(relayFolder, 'deploy')

const wrangler = path.join(deployFolder, 'node_modules/.bin/wrangler')

export function stop(lines: string[]): never {
  console.error(lines.join('\n'))
  process.exit(1)
}

export function step(name: string) {
  console.log(`\n▸ ${name}`)
}

interface RunOptions {
  cwd?: string
  quiet?: boolean
  env?: Record<string, string>
  input?: string
  failure?: string[]
}

/** Without `--config`, Wrangler prefers an untracked `wrangler.json`. */
export async function runWrangler(
  args: string[],
  options: Omit<RunOptions, 'cwd'>
): Promise<string> {
  return run([wrangler, ...args, '--config', relayConfigPath], {
    ...options,
    cwd: relayFolder,
  })
}

export async function run(
  command: string[],
  {cwd = root, quiet = false, env = {}, input, failure}: RunOptions = {}
): Promise<string> {
  const child = Bun.spawn(command, {
    cwd,
    stdin: input === undefined ? 'inherit' : new Blob([input]),
    stdout: 'pipe',
    stderr: 'inherit',
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
      ...env,
    },
  })

  const output = await new Response(child.stdout).text()

  if (!quiet) process.stdout.write(output)

  if ((await child.exited) !== 0) {
    stop(failure ?? [`${command.join(' ')} failed.`])
  }

  return output.trim()
}
