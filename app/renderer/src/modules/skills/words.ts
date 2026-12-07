import type {PluginEntry, Skill} from '@uz/contract/skills'

export function skillsLine(skills: Skill[]) {
  return `Skills: ${skills.map(({name}) => name).join(', ')}`
}

export function toReview(plugin: PluginEntry) {
  return plugin.mcpServers.filter(server => server.toReview)
}

export function changesToReview(count: number) {
  return count === 1 ? '1 change to review' : `${count} changes to review`
}
