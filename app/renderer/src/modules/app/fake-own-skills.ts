import type {FakeSnapshot} from './fake-tree-files'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {
  NamedSkill,
  OwnSkill,
  OwnSkillSwitch,
  PluginEntry,
  SkillClash,
  SkillFolderEntry,
  SkillOrigin,
} from '@uz/contract/skills'
import type {Tree} from '@uz/contract/trees'
import type {Reply} from '@uz/contract/turns'

import {calledAs, clashKeys} from '@uz/contract/skills'

export type OwnSkillCommand = Extract<
  Command,
  {type: 'tree.own-skills' | 'tree.set-own-skill'}
>

export function isOwnSkillCommand(
  command: Command
): command is OwnSkillCommand {
  return (
    command.type === 'tree.own-skills' || command.type === 'tree.set-own-skill'
  )
}

interface FakeOwnSkillsInput {
  folders: SkillFolderEntry[]
  plugins: PluginEntry[]
  trees: Tree[]
  replies: Reply[]
  /** By Reply id: each one's Working copy. */
  snapshots: Record<string, FakeSnapshot>
  changeTree: (
    treeId: string,
    edit: (tree: Tree) => Tree
  ) => CommandOutcome<CommandType>
}

interface SkillOn {
  skill: NamedSkill
  origin: SkillOrigin
  off: (tree: Tree) => Tree
}

const SKILL_FILE = /^(\.(?:agents|claude)\/skills\/([^/]+))\/SKILL\.md$/u

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

/** Each `SKILL.md` in a Working copy's own Skill folders. */
function ownSkillsIn(snapshot: FakeSnapshot | undefined): OwnSkill[] {
  return (snapshot?.files ?? []).flatMap(file => {
    const [, path, name] = SKILL_FILE.exec(file.path) ?? []

    if (path === undefined || name === undefined || file.change === 'deleted') {
      return []
    }

    return [
      {
        path,
        name,
        description: `What ${name} does.`,
        folder: `/Users/sam/trees/${path}`,
        namespace: null,
      },
    ]
  })
}

/** Of two new Skills with one name, the `.agents/skills` one comes first. */
function agentsFirst(skills: OwnSkill[]) {
  return skills.toSorted(
    (a, b) =>
      Number(a.path.startsWith('.claude/')) -
      Number(b.path.startsWith('.claude/'))
  )
}

function ownOn(tree: Tree): SkillOn[] {
  return tree.ownSkills
    .filter(own => own.on)
    .map(own => ({
      skill: own,
      origin: {type: 'tree', path: own.path},
      off: each => ({
        ...each,
        ownSkills: each.ownSkills.map(other =>
          other.path === own.path ? {...other, on: false} : other
        ),
      }),
    }))
}

export function fakeOwnSkills({
  folders,
  plugins,
  trees,
  replies,
  snapshots,
  changeTree,
}: FakeOwnSkillsInput) {
  function libraryOn(tree: Tree): SkillOn[] {
    const fromFolders = folders.flatMap(entry =>
      entry.skills
        .filter(skill =>
          tree.folderSkills.some(
            ref => ref.folderId === entry.id && ref.name === skill.name
          )
        )
        .map((skill): SkillOn => ({
          skill,
          origin: {type: 'folder', folder: entry.folder},
          off: each => ({
            ...each,
            folderSkills: each.folderSkills.filter(
              ref => ref.folderId !== entry.id || ref.name !== skill.name
            ),
          }),
        }))
    )

    const fromPlugins = plugins.flatMap(plugin =>
      plugin.skills
        .filter(skill =>
          tree.pluginSkills.some(
            ref => ref.pluginId === plugin.id && ref.name === skill.name
          )
        )
        .map((skill): SkillOn => ({
          skill,
          origin: {type: 'plugin', name: plugin.name, folder: plugin.folder},
          off: each => ({
            ...each,
            pluginSkills: each.pluginSkills.filter(
              ref => ref.pluginId !== plugin.id || ref.name !== skill.name
            ),
            wholePluginIds: each.wholePluginIds.filter(id => id !== plugin.id),
          }),
        }))
    )

    return [...fromFolders, ...fromPlugins]
  }

  function onWithItsName(tree: Tree, skill: NamedSkill) {
    const keys = clashKeys(skill)

    return [...libraryOn(tree), ...ownOn(tree)].filter(each =>
      clashKeys(each.skill).some(key => keys.includes(key))
    )
  }

  /** On, unless a Skill on in the Tree has its name. */
  function recordFound(tree: Tree, skills: OwnSkill[]): Tree {
    const recorded: OwnSkillSwitch[] = [...tree.ownSkills]

    for (const {path, name, namespace} of agentsFirst(skills)) {
      if (recorded.some(each => each.path === path)) continue

      const taken = onWithItsName(
        {...tree, ownSkills: recorded},
        {
          name,
          namespace,
        }
      )

      recorded.push({path, name, namespace, on: taken.length === 0})
    }

    return recorded.length === tree.ownSkills.length
      ? tree
      : {...tree, ownSkills: recorded}
  }

  function newestReply(treeId: string) {
    return replies
      .filter(reply => reply.treeId === treeId)
      .toSorted(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
      )[0]?.id
  }

  function scan(tree: Tree, replyId: string | null) {
    const inFolder =
      replyId ?? newestReply(tree.id) ?? tree.linkedFolder?.replyId

    const skills = inFolder ? ownSkillsIn(snapshots[inFolder]) : []
    const recorded = recordFound(tree, skills)

    if (recorded !== tree) changeTree(tree.id, () => recorded)

    return {skills}
  }

  /** Switching one on switches off every other on with its name. */
  function setOwnSkill(tree: Tree, path: string, on: boolean) {
    const own = tree.ownSkills.find(each => each.path === path)

    if (!own) return null

    const others = on ? onWithItsName(tree, own) : []

    const switched = {
      ...tree,
      ownSkills: tree.ownSkills.map(each =>
        each.path === path ? {...each, on} : each
      ),
    }

    const next = others.reduce((each, other) => other.off(each), switched)

    const clashes: SkillClash[] = others.map(other => ({
      name: calledAs(own),
      on: {type: 'tree', path},
      off: other.origin,
    }))

    changeTree(tree.id, () => next)

    return {tree: next, clashes}
  }

  return function answer(
    command: OwnSkillCommand
  ): CommandOutcome<CommandType> {
    const tree = trees.find(each => each.id === command.treeId)

    if (!tree) return gone

    if (command.type === 'tree.own-skills') {
      return {ok: true, value: scan(tree, command.replyId)}
    }

    const switched = setOwnSkill(tree, command.path, command.on)

    return switched ? {ok: true, value: switched} : gone
  }
}
