import type {schema} from '#modules/database/main'
import type {Skill} from '@uz/contract/skills'

type PluginRow = typeof schema.plugins.$inferSelect

/** Undefined when the last scan recorded none, as for a row an older app wrote. */
function recorded(plugins: Record<string, string | null>, name: string) {
  return Object.hasOwn(plugins, name) ? plugins[name] : undefined
}

/** Its Skill as the last scan named it, plainly when it hasn't. */
export function namedIn(
  plugin: Pick<PluginRow, 'skillPlugins'>,
  name: string
): Pick<Skill, 'name' | 'plugin'> {
  return {name, plugin: recorded(plugin.skillPlugins, name) ?? null}
}

export function pluginsOf(skills: Skill[]) {
  return Object.fromEntries(skills.map(skill => [skill.name, skill.plugin]))
}

/** Whether a Skill it held at the last scan and still holds has a new name. */
export function renamed(
  plugin: Pick<PluginRow, 'skillNames' | 'skillPlugins'>,
  now: Record<string, string | null>
) {
  return plugin.skillNames.some(
    name =>
      Object.hasOwn(now, name) &&
      recorded(plugin.skillPlugins, name) !== now[name]
  )
}
