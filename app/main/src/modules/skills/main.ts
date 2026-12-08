import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {Mcp} from '#modules/mcp-servers/main'
import type {NewTreeSkills, SkillRef} from '#modules/trees/main'
import type {Switchable} from './switched-on'
import type {AppEvent} from '@uz/contract/events'
import type {ReplyRequest} from '@uz/contract/host'
import type {
  FolderSkillRef,
  PluginSkillRef,
  SkillConfig,
  SkillLibrary,
  VendorSkillFolder,
} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {mcpServerConfigs} from '#modules/mcp-servers/main'
import {and, eq} from 'drizzle-orm'
import path from 'node:path'

import {createSkillFolders} from './library'
import {ownSkillsIn, recordOwnSkills} from './own'
import {pluginFound} from './plugin'
import {createPluginRows} from './plugins'
import {namedIn} from './skill-namespaces'
import {
  clashesWith,
  folderSkill,
  onInTree,
  ownSkill,
  pluginSkill,
  sameRef,
  scannedFolderSkill,
  settleClashes,
  takeInGains,
} from './switched-on'

export type {Switchable} from './switched-on'

export {clashesWith} from './switched-on'

type SkillsChanged = Extract<AppEvent, {type: 'SKILLS_CHANGED'}>

type Untold = Pick<SkillsChanged, 'clashes' | 'newParts'>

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
  /** False when no window heard it. */
  publish: (event: AppEvent) => boolean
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

  /** What rescans found that no window has heard of yet. */
  let untold: Untold = {
    clashes: [],
    newParts: [],
  }

  function libraryChanged(): SkillsChanged {
    return {type: 'SKILLS_CHANGED', skills: list(), clashes: [], newParts: []}
  }

  function publishLibrary() {
    const event = {...libraryChanged(), ...untold}

    if (publish(event)) untold = {clashes: [], newParts: []}

    return event.skills
  }

  /** Tells all but the Skill library itself; true when something changed. */
  function rescanServers() {
    if (!loginEnvironment) return false

    const rescanned = pluginRows.rescan(loginEnvironment, now())

    if (!rescanned.changed) return false

    const settled = settleClashes(db, rescanned.renamedIds)
    const takenIn = takeInGains(db, rescanned.gained)

    untold = {
      clashes: [...untold.clashes, ...settled.clashes, ...takenIn.clashes],
      newParts: [...untold.newParts, ...takenIn.newParts],
    }

    for (const serverId of rescanned.staleServerIds) mcp.forgetStatus(serverId)

    publish(mcp.libraryChanged())

    const treeIds = new Set([
      ...rescanned.treeIds,
      ...settled.treeIds,
      ...takenIn.treeIds,
    ])

    for (const treeId of treeIds) onTreeChanged(treeId)

    mcp.check(
      mcp.library
        .inUse()
        .filter(server => rescanned.staleServerIds.includes(server.id))
    )

    return true
  }

  function rescanPlugins() {
    const toTell = untold.clashes.length + untold.newParts.length

    if (rescanServers() || toTell > 0) publishLibrary()
  }

  async function publishOnceRead() {
    loginEnvironment = await environment
    rescanPlugins()
  }

  void publishOnceRead()

  /**
   * Its Skills now, those of its servers no change holds off, and whether one
   * does.
   */
  function pluginParts(id: string) {
    const entry = pluginRows.entry(id, loginEnvironment ?? {})

    return (
      entry && {
        held: entry.mcpServers.some(server => server.toReview),
        skills: entry.skills.map(skill => pluginSkill(entry, skill)),
        servers: entry.mcpServers.flatMap(
          ({id: serverId, transport, toReview}) =>
            toReview ? [] : [{id: serverId, transport}]
        ),
      }
    )
  }

  /** Records a switch for each of its Skills no scan found before. */
  function scanOwn(treeId: string, folder: string) {
    const found = ownSkillsIn(folder)

    const recorded = recordOwnSkills(db, treeId, found)

    if (recorded) onTreeChanged(treeId)

    if (recorded && recorded.clashes.length > 0) {
      untold = {...untold, clashes: [...untold.clashes, ...recorded.clashes]}
      publishLibrary()
    }

    return found
  }

  /** Every Skill in the library, its folder's or Plugin's oldest first. */
  function librarySkills() {
    const ofFolders = folders.scanned().map(({entry, createdAt}) => ({
      createdAt,
      onInNewTrees: entry.onInNewTrees,
      skills: entry.skills.map(skill =>
        folderSkill(entry.id, skill, entry.folder)
      ),
    }))

    const ofPlugins = pluginRows
      .scanned(loginEnvironment ?? {})
      .map(plugin => ({
        createdAt: plugin.createdAt,
        onInNewTrees: plugin.onInNewTrees,
        skills: plugin.skills.map(skill => pluginSkill(plugin, skill)),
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

    /** Reads every Plugin's servers again, and tells the library afresh. */
    rescan(): SkillLibrary {
      rescanServers()

      return publishLibrary()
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
    switchable(ref: FolderSkillRef | PluginSkillRef): Switchable | null {
      if ('folderId' in ref) {
        const folder = folders.folderOf(ref.folderId)

        return folder === null
          ? null
          : scannedFolderSkill(ref.folderId, ref.name, folder)
      }

      const plugin = pluginRows.row(ref.pluginId)

      return plugin && pluginSkill(plugin, namedIn(plugin, ref.name))
    },

    /** Null when no scan has found it in the Tree. */
    ownSwitchable(treeId: string, at: string): Switchable | null {
      const row = db
        .select()
        .from(schema.treeOwnSkills)
        .where(
          and(
            eq(schema.treeOwnSkills.treeId, treeId),
            eq(schema.treeOwnSkills.path, at)
          )
        )
        .get()

      return row ? ownSkill(row) : null
    },

    ownSkills: (treeId: string, folder: string | null) =>
      folder === null ? [] : scanOwn(treeId, folder),

    switchedOn: (treeId: string) => onInTree(db, treeId),

    pluginOfServer: (serverId: string) => pluginRows.pluginOfServer(serverId),

    /**
     * Each of its Skills on, or off for one on with its name, and each server
     * it has in use on.
     */
    wholeIn(treeId: string, pluginId: string) {
      const parts = pluginParts(pluginId)

      if (!parts) return false

      const on = onInTree(db, treeId)
      const servers = mcpServerConfigs(db, treeId)

      return (
        parts.skills.every(
          skill =>
            on.some(other => sameRef(other.ref, skill.ref)) ||
            clashesWith(skill, on).length > 0
        ) &&
        parts.servers.every(server =>
          servers.some(other => other.id === server.id)
        )
      )
    },

    pluginParts,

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
        wholePluginIds: pluginRows
          .scanned(loginEnvironment ?? {})
          .flatMap(plugin => (plugin.onInNewTrees ? [plugin.id] : [])),
      }
    },

    /**
     * The Tree's Skills, and every folder Codex must be told of. Rescans
     * Plugins first, so a changed local server stays off.
     */
    forReply(
      treeId: string,
      workingCopy: string
    ): Pick<ReplyRequest, 'skills' | 'skillRoots' | 'mcpServers'> {
      rescanPlugins()

      const own = scanOwn(treeId, workingCopy)

      const library = folders.list()
      const scanned = pluginRows.scanned(loginEnvironment ?? {})
      const on = onInTree(db, treeId)

      function isOn(ref: SkillRef) {
        return on.some(skill => sameRef(skill.ref, ref))
      }

      const ownOn = own.filter(({path: at}) => isOn({path: at}))

      const skills: SkillConfig[] = [
        ...library.flatMap(entry =>
          entry.skills
            .filter(({name}) => isOn({folderId: entry.id, name}))
            .map(({name, folder, namespace}) => ({name, folder, namespace}))
        ),
        ...scanned.flatMap(plugin =>
          plugin.skills
            .filter(({name}) => isOn({pluginId: plugin.id, name}))
            .map(({name, folder, namespace}) => ({name, folder, namespace}))
        ),
        ...ownOn.map(({name, folder, namespace}) => ({
          name,
          folder,
          namespace,
        })),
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
            // Codex reads only `.agents/skills` from the Working copy.
            ...ownOn.flatMap(skill =>
              skill.path.startsWith('.claude/') ? [skill.folder] : []
            ),
          ]),
        ],
      }
    },
  }
}
