import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {Mcp} from '#modules/mcp-servers/main'
import type {NewTreeSkills} from '#modules/trees/main'
import type {AppEvent} from '@uz/contract/events'
import type {ReplyRequest} from '@uz/contract/host'
import type {
  SkillConfig,
  SkillLibrary,
  VendorSkillFolder,
} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {mcpServerConfigs} from '#modules/mcp-servers/main'
import {eq} from 'drizzle-orm'
import path from 'node:path'

import {createSkillFolders} from './library'
import {pluginFound} from './plugin'
import {createPluginRows} from './plugins'

type SkillsChanged = Extract<AppEvent, {type: 'SKILLS_CHANGED'}>

const VENDOR_FOLDERS: Record<VendorSkillFolder, string[]> = {
  claude: ['.claude', 'skills'],
  agents: ['.agents', 'skills'],
}

interface SkillsOptions {
  db: Database
  home: string
  /** The login shell's, read once at launch: a Plugin's servers use it. */
  environment: Promise<Environment>
  pickFolder: (buttonLabel: string) => Promise<string | null>
  publish: (event: AppEvent) => void
  mcp: Pick<Mcp, 'library' | 'libraryChanged' | 'forgetStatus' | 'check'>
  onTreeChanged: (treeId: string) => void
  now: () => Date
}

export type Skills = ReturnType<typeof createSkills>

export function createSkills({
  db,
  home,
  environment,
  pickFolder,
  publish,
  mcp,
  onTreeChanged,
  now,
}: SkillsOptions) {
  const folders = createSkillFolders(db)
  const pluginRows = createPluginRows(db)
  let loginEnvironment: Environment | null = null

  function list(): SkillLibrary {
    return {
      folders: folders.list(),
      plugins: pluginRows.list(loginEnvironment ?? {}),
    }
  }

  function libraryChanged(): SkillsChanged {
    return {type: 'SKILLS_CHANGED', skills: list()}
  }

  /** Tells all but the Skill library itself; true when something changed. */
  function rescanServers() {
    if (!loginEnvironment) return false

    const rescanned = pluginRows.rescan(loginEnvironment, now())

    if (!rescanned.changed) return false

    for (const serverId of rescanned.forget) mcp.forgetStatus(serverId)

    publish(mcp.libraryChanged())

    for (const treeId of rescanned.treeIds) onTreeChanged(treeId)

    mcp.check(
      mcp.library.inUse().filter(server => rescanned.forget.includes(server.id))
    )

    return true
  }

  function rescanPlugins() {
    if (rescanServers()) publish(libraryChanged())
  }

  async function publishOnceRead() {
    loginEnvironment = await environment
    rescanPlugins()
  }

  void publishOnceRead()

  function onInTree(treeId: string) {
    const names = new Set(
      db
        .select({name: schema.treeSkills.name})
        .from(schema.treeSkills)
        .where(eq(schema.treeSkills.treeId, treeId))
        .all()
        .map(row => row.name)
    )

    const pluginSkills = db
      .select()
      .from(schema.treePluginSkills)
      .where(eq(schema.treePluginSkills.treeId, treeId))
      .all()

    return {
      names,
      pluginSkill: (pluginId: string, name: string) =>
        pluginSkills.some(
          skill => skill.pluginId === pluginId && skill.name === name
        ),
    }
  }

  return {
    list,

    libraryChanged,

    /** Null when the user closed the picker. */
    async addFolder(vendor: VendorSkillFolder | null) {
      const folder =
        vendor === null
          ? await pickFolder('Add Folder')
          : path.join(home, ...VENDOR_FOLDERS[vendor])

      return folder === null ? null : folders.add(path.resolve(folder), now())
    },

    setFolderOnInNewTrees(id: string, on: boolean) {
      return folders.setOnInNewTrees(id, on)
    },

    deleteFolder(id: string) {
      return folders.delete(id)
    },

    /** Reads every Plugin's servers again, and the library afresh. */
    rescan(): SkillLibrary {
      rescanServers()

      return list()
    },

    /** Saves nothing; null when the user closed the picker. */
    async readPlugin() {
      const folder = await pickFolder('Add Plugin')

      return folder === null
        ? null
        : pluginFound(path.resolve(folder), await environment)
    },

    async addPlugin(folder: string) {
      const env = await environment

      const added = pluginRows.add(
        pluginFound(path.resolve(folder), env),
        now()
      )

      const entry = pluginRows.entry(added.id, env)

      if (!entry) throw new Error('That Plugin was not saved.')

      return {entry, servers: added.servers}
    },

    pluginEntry(id: string) {
      return pluginRows.entry(id, loginEnvironment ?? {})
    },

    /** The servers it now has on, for a status check; null when it's gone. */
    setPluginOnInNewTrees(id: string, on: boolean) {
      return pluginRows.setOnInNewTrees(id, on)
    },

    deletePlugin(id: string) {
      return pluginRows.delete(id)
    },

    /** The servers it held for review; null when it's gone. */
    acceptChanges(id: string) {
      return pluginRows.acceptChanges(id)
    },

    /** Its Skills now, and those of its servers no change holds off. */
    pluginParts(id: string) {
      const entry = pluginRows.entry(id, loginEnvironment ?? {})

      return (
        entry && {
          skillNames: entry.skills.map(skill => skill.name),
          servers: entry.mcpServers.flatMap(
            ({id: serverId, transport, toReview}) =>
              toReview ? [] : [{id: serverId, transport}]
          ),
        }
      )
    },

    /** Read before the Tree is saved: each library's "On in new Trees". */
    newTreeSkills(): NewTreeSkills {
      return {
        skillNames: folders.namesOnInNewTrees(),
        pluginSkills: pluginRows
          .scanned(loginEnvironment ?? {})
          .filter(plugin => plugin.onInNewTrees)
          .flatMap(plugin =>
            plugin.skills.map(({name}) => ({pluginId: plugin.id, name}))
          ),
      }
    },

    /**
     * The Tree's Skills, one per name with the library's first, and every
     * folder Codex must be told of. Reads each Plugin's servers again first.
     */
    /** After a Plugin rescan, which can hold a changed server off. */
    forReply(
      treeId: string
    ): Pick<ReplyRequest, 'skills' | 'skillRoots' | 'mcpServers'> {
      rescanPlugins()

      const library = folders.list()
      const scanned = pluginRows.scanned(loginEnvironment ?? {})
      const on = onInTree(treeId)
      const skills = new Map<string, SkillConfig>()

      for (const {name, folder} of library.flatMap(entry => entry.skills)) {
        if (on.names.has(name)) skills.set(name, {name, folder})
      }

      for (const plugin of scanned) {
        for (const {name, folder} of plugin.skills) {
          if (!skills.has(name) && on.pluginSkill(plugin.id, name)) {
            skills.set(name, {name, folder})
          }
        }
      }

      return {
        mcpServers: mcpServerConfigs(db, treeId),
        skills: [...skills.values()],
        skillRoots: [
          ...new Set([
            ...library
              .filter(entry => !entry.missing)
              .map(entry => entry.folder),
            ...scanned.flatMap(plugin =>
              plugin.skills.map(skill => skill.folder)
            ),
          ]),
        ],
      }
    },
  }
}
