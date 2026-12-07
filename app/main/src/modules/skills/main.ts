import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {Mcp} from '#modules/mcp-servers/main'
import type {NewTreeSkills, SkillRef} from '#modules/trees/main'
import type {AppEvent} from '@uz/contract/events'
import type {ReplyRequest} from '@uz/contract/host'
import type {
  PluginEntry,
  SkillConfig,
  SkillLibrary,
  SkillOrigin,
  VendorSkillFolder,
} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {mcpServerConfigs} from '#modules/mcp-servers/main'
import {calledAs, sameCall} from '@uz/contract/skills'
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

/** A Skill a Tree can switch, by the name the Model knows it by. */
export interface Switchable {
  ref: SkillRef
  calledAs: string
  origin: SkillOrigin
}

function sameRef(a: SkillRef, b: SkillRef) {
  return (
    a.name === b.name &&
    ('folderId' in a
      ? 'folderId' in b && a.folderId === b.folderId
      : 'pluginId' in b && a.pluginId === b.pluginId)
  )
}

/** The Skills in `on` the Model would know by the same name as `skill`. */
export function clashesWith(skill: Switchable, on: Switchable[]) {
  return on.filter(
    other =>
      sameCall(other.calledAs, skill.calledAs) && !sameRef(other.ref, skill.ref)
  )
}

function folderSkill(
  folderId: string,
  name: string,
  folder: string
): Switchable {
  return {
    ref: {folderId, name},
    calledAs: name,
    origin: {type: 'folder', folder},
  }
}

function pluginSkill(
  plugin: Pick<PluginEntry, 'id' | 'name' | 'namespaced'>,
  name: string
): Switchable {
  return {
    ref: {pluginId: plugin.id, name},
    calledAs: calledAs(name, plugin),
    origin: {type: 'plugin', name: plugin.name},
  }
}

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

    for (const serverId of rescanned.staleServerIds) mcp.forgetStatus(serverId)

    publish(mcp.libraryChanged())

    for (const treeId of rescanned.treeIds) onTreeChanged(treeId)

    mcp.check(
      mcp.library
        .inUse()
        .filter(server => rescanned.staleServerIds.includes(server.id))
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

  function onInTree(treeId: string): Switchable[] {
    const ofFolders = db
      .select({
        folderId: schema.treeSkills.skillFolderId,
        name: schema.treeSkills.name,
        folder: schema.skillFolders.folder,
      })
      .from(schema.treeSkills)
      .innerJoin(
        schema.skillFolders,
        eq(schema.skillFolders.id, schema.treeSkills.skillFolderId)
      )
      .where(eq(schema.treeSkills.treeId, treeId))
      .all()

    const ofPlugins = db
      .select({
        name: schema.treePluginSkills.name,
        plugin: schema.plugins,
      })
      .from(schema.treePluginSkills)
      .innerJoin(
        schema.plugins,
        eq(schema.plugins.id, schema.treePluginSkills.pluginId)
      )
      .where(eq(schema.treePluginSkills.treeId, treeId))
      .all()

    return [
      ...ofFolders.map(({folderId, name, folder}) =>
        folderSkill(folderId, name, folder)
      ),
      ...ofPlugins.map(({name, plugin}) => pluginSkill(plugin, name)),
    ]
  }

  /** Every Skill in the library, its folder's or Plugin's oldest first. */
  function librarySkills() {
    const ofFolders = folders.scanned().map(({entry, createdAt}) => ({
      createdAt,
      onInNewTrees: entry.onInNewTrees,
      skills: entry.skills.map(({name}) =>
        folderSkill(entry.id, name, entry.folder)
      ),
    }))

    const ofPlugins = pluginRows
      .scanned(loginEnvironment ?? {})
      .map(plugin => ({
        createdAt: plugin.createdAt,
        onInNewTrees: plugin.onInNewTrees,
        skills: plugin.skills.map(({name}) => pluginSkill(plugin, name)),
      }))

    return [...ofFolders, ...ofPlugins].toSorted(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
    )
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

    /** Null when its folder or Plugin left the library. */
    switchable(ref: SkillRef): Switchable | null {
      if ('folderId' in ref) {
        const folder = folders.folderOf(ref.folderId)

        return folder === null
          ? null
          : folderSkill(ref.folderId, ref.name, folder)
      }

      const plugin = pluginRows.row(ref.pluginId)

      return plugin && pluginSkill(plugin, ref.name)
    },

    switchedOn: onInTree,

    /** Its Skills now, and those of its servers no change holds off. */
    pluginParts(id: string) {
      const entry = pluginRows.entry(id, loginEnvironment ?? {})

      return (
        entry && {
          skills: entry.skills.map(({name}) => pluginSkill(entry, name)),
          servers: entry.mcpServers.flatMap(
            ({id: serverId, transport, toReview}) =>
              toReview ? [] : [{id: serverId, transport}]
          ),
        }
      )
    },

    /**
     * Read before the Tree is saved: each library's "On in new Trees", and of
     * Skills the Model would call the same, the one added first.
     */
    newTreeSkills(): NewTreeSkills {
      const taken: Switchable[] = []

      for (const source of librarySkills()) {
        if (!source.onInNewTrees) continue

        for (const skill of source.skills) {
          if (clashesWith(skill, taken).length === 0) taken.push(skill)
        }
      }

      return {
        folderSkills: taken.flatMap(({ref}) =>
          'folderId' in ref ? [ref] : []
        ),
        pluginSkills: taken.flatMap(({ref}) =>
          'pluginId' in ref ? [ref] : []
        ),
      }
    },

    /**
     * The Tree's Skills, and every folder Codex must be told of. Rescans
     * Plugins first, so a changed local server stays off.
     */
    forReply(
      treeId: string
    ): Pick<ReplyRequest, 'skills' | 'skillRoots' | 'mcpServers'> {
      rescanPlugins()

      const library = folders.list()
      const scanned = pluginRows.scanned(loginEnvironment ?? {})
      const on = onInTree(treeId)

      function isOn(ref: SkillRef) {
        return on.some(skill => sameRef(skill.ref, ref))
      }

      const skills: SkillConfig[] = [
        ...library.flatMap(entry =>
          entry.skills
            .filter(({name}) => isOn({folderId: entry.id, name}))
            .map(({name, folder}) => ({name, folder, plugin: null}))
        ),
        ...scanned.flatMap(plugin =>
          plugin.skills
            .filter(({name}) => isOn({pluginId: plugin.id, name}))
            .map(({name, folder}) => ({
              name,
              folder,
              plugin: plugin.namespaced ? plugin.name : null,
            }))
        ),
      ]

      return {
        mcpServers: mcpServerConfigs(db, treeId),
        skills,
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
