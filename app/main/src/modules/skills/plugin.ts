import type {Environment} from '#modules/login-shell/main'
import type {PluginFound, Skill} from '@uz/contract/skills'

import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import {pluginServers} from './plugin-servers'
import {scanSkillFolder} from './scan'

const MANIFESTS = ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json']

const MARKETPLACES = [
  '.claude-plugin/marketplace.json',
  '.agents/plugins/marketplace.json',
]

const PathsSchema = z.union([z.string(), z.array(z.string())])

const ManifestSchema = z.looseObject({
  name: z.string().trim().min(1).optional().catch(undefined),
  skills: PathsSchema.optional().catch(undefined),
  mcpServers: z.unknown().optional(),
})

type Manifest = z.infer<typeof ManifestSchema>

const UNSUPPORTED: {words: string; key: string | null; paths: string[]}[] = [
  {words: 'Hooks, which never run', key: 'hooks', paths: ['hooks/hooks.json']},
  {words: 'Commands', key: 'commands', paths: ['commands']},
  {words: 'Agents', key: 'agents', paths: ['agents']},
  {words: 'Output styles', key: 'outputStyles', paths: ['output-styles']},
  {words: 'LSP servers', key: 'lspServers', paths: ['.lsp.json']},
  {words: 'Monitors', key: null, paths: ['monitors']},
  {words: 'Programs in its bin folder', key: null, paths: ['bin']},
]

class PluginRefusedError extends Error {}

function exists(file: string) {
  return fs.existsSync(file)
}

function readManifest(folder: string): Manifest | null {
  const relative = MANIFESTS.find(file => exists(path.join(folder, file)))

  if (!relative) return null

  try {
    return ManifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(folder, relative), 'utf8'))
    )
  } catch (error) {
    throw new PluginRefusedError(
      'This Plugin’s settings can’t be read. Get a fresh copy from where you found it, then add it again.',
      {cause: error}
    )
  }
}

function skillsOf(folder: string, manifest: Manifest | null) {
  const listed = manifest?.skills
  const paths = listed === undefined ? [] : [listed].flat()

  const roots = [
    path.join(folder, 'skills'),
    ...paths.map(each => path.resolve(folder, each)),
  ]

  if (listed === undefined && exists(path.join(folder, 'SKILL.md'))) {
    roots.push(folder)
  }

  const byName = new Map<string, Skill>()

  for (const skill of roots.flatMap(root => scanSkillFolder(root).skills)) {
    if (!byName.has(skill.name)) byName.set(skill.name, skill)
  }

  return [...byName.values()]
}

function unsupportedIn(folder: string, manifest: Manifest | null) {
  return UNSUPPORTED.flatMap(({words, key, paths}) =>
    (key !== null && manifest?.[key] !== undefined) ||
    paths.some(each => exists(path.join(folder, each)))
      ? [words]
      : []
  )
}

/** What the folder holds now; throws, in plain words, when it can't be read. */
export function readPlugin(
  folder: string,
  env: Environment
): PluginFound & {manifest: boolean} {
  if (!fs.statSync(folder, {throwIfNoEntry: false})?.isDirectory()) {
    throw new PluginRefusedError(
      'That folder can’t be opened. Check that it’s still on this computer, then add it again.'
    )
  }

  const manifest = readManifest(folder)
  const {servers, dropped} = pluginServers(folder, manifest?.mcpServers, env)

  return {
    folder,
    name: manifest?.name ?? path.basename(folder),
    skills: skillsOf(folder, manifest),
    mcpServers: servers,
    unsupported: unsupportedIn(folder, manifest),
    dropped,
    manifest: manifest !== null,
  }
}

/** A folder to add as a Plugin, refused in plain words when it isn't one. */
export function pluginFound(folder: string, env: Environment): PluginFound {
  const {manifest, ...found} = readPlugin(folder, env)
  const empty = found.skills.length === 0 && found.mcpServers.length === 0

  if (
    empty &&
    !manifest &&
    MARKETPLACES.some(file => exists(path.join(folder, file)))
  ) {
    throw new PluginRefusedError(
      'This folder holds several Plugins. Add the folder of one of them instead.'
    )
  }

  if (empty) {
    throw new PluginRefusedError(
      'This folder has no Skills or MCP servers the app can use. Add a different Plugin instead.'
    )
  }

  return found
}
