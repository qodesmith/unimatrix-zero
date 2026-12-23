import type {schema} from '#modules/database/main'
import type {NamedSkill, Skill} from '@uz/contract/skills'

type PluginRow = typeof schema.plugins.$inferSelect

type Namespaces = PluginRow['skillNamespaces']

/** Undefined when the last scan recorded none, as for a row an older app wrote. */
function recorded(namespaces: Namespaces, name: string) {
  return Object.hasOwn(namespaces, name) ? namespaces[name] : undefined
}

export function namedIn(
  plugin: Pick<PluginRow, 'skillNamespaces'>,
  name: string
): NamedSkill {
  return {name, namespace: recorded(plugin.skillNamespaces, name) ?? null}
}

export function namespacesOf(skills: Skill[]): Namespaces {
  return Object.fromEntries(skills.map(skill => [skill.name, skill.namespace]))
}

export function renamed(
  plugin: Pick<PluginRow, 'skillNames' | 'skillNamespaces'>,
  now: Namespaces
) {
  return plugin.skillNames.some(
    name =>
      Object.hasOwn(now, name) &&
      recorded(plugin.skillNamespaces, name) !== now[name]
  )
}
