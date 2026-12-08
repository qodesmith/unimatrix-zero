import type {Command} from '@uz/contract/commands'
import type {
  OwnSkillSwitch,
  PluginEntry,
  PluginSkillRef,
} from '@uz/contract/skills'

import {Refusal} from '#modules/bridge/main'
import {ServerNotes, whatItRuns} from '#modules/mcp-servers/main'
import {Group, Toggle} from '#modules/settings/main'

import {ownOnWithItsName} from '../clashes'
import {useTreeSwitch} from '../tree-switch'
import {useSkillLibrary} from '../use-skills'
import {ChangesToReview} from './ChangesToReview'
import {OnInsteadNote} from './OnInsteadNote'

interface TreePluginsProps {
  treeId: string
  pluginSkills: PluginSkillRef[]
  ownSkills: OwnSkillSwitch[]
  mcpServerIds: string[]
  wholePluginIds: string[]
}

export function TreePlugins({
  treeId,
  pluginSkills,
  ownSkills,
  mcpServerIds,
  wholePluginIds,
}: TreePluginsProps) {
  const {plugins} = useSkillLibrary()
  const switchOne = useTreeSwitch()

  return (
    <Group legend="Plugins">
      {plugins.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No Plugins yet. Add them in Settings → Tools, then turn them on here.
        </p>
      ) : (
        plugins.map(plugin => (
          <PluginSwitches
            key={plugin.id}
            plugin={plugin}
            nameShared={plugins.some(
              other => other.id !== plugin.id && other.name === plugin.name
            )}
            skillOn={name =>
              pluginSkills.some(
                ref => ref.pluginId === plugin.id && ref.name === name
              )
            }
            ownSkills={ownSkills}
            whole={wholePluginIds.includes(plugin.id)}
            serverOn={id => mcpServerIds.includes(id)}
            run={command => void switchOne.run({...command, treeId})}
          />
        ))
      )}
      <Refusal error={switchOne.error} />
    </Group>
  )
}

type WithoutTree<T> = T extends unknown ? Omit<T, 'treeId'> : never

type Switch = WithoutTree<
  Extract<
    Command,
    {type: 'tree.set-plugin' | 'tree.set-plugin-skill' | 'tree.set-mcp-server'}
  >
>

interface PluginSwitchesProps {
  plugin: PluginEntry
  nameShared: boolean
  skillOn: (name: string) => boolean
  ownSkills: OwnSkillSwitch[]
  whole: boolean
  serverOn: (id: string) => boolean
  run: (command: Switch) => void
}

function PluginSwitches({
  plugin,
  nameShared,
  skillOn,
  ownSkills,
  whole,
  serverOn,
  run,
}: PluginSwitchesProps) {
  return (
    <div
      role="group"
      aria-label={
        nameShared ? `${plugin.name} at ${plugin.folder}` : plugin.name
      }
      className="flex flex-col gap-2"
    >
      <Toggle
        label={plugin.name}
        description={
          nameShared ? (
            <>
              All its Skills and MCP servers at once.
              <span className="block font-mono text-xs break-all">
                From {plugin.folder}
              </span>
            </>
          ) : (
            'All its Skills and MCP servers at once.'
          )
        }
        checked={whole}
        onChange={on => run({type: 'tree.set-plugin', pluginId: plugin.id, on})}
      />
      <div className="flex flex-col gap-2 pl-11">
        {plugin.skills.map(skill => (
          <Toggle
            key={skill.name}
            label={skill.name}
            description={
              <>
                {skill.description}
                <OnInsteadNote
                  other={
                    skillOn(skill.name)
                      ? null
                      : ownOnWithItsName(ownSkills, skill)
                  }
                />
              </>
            }
            checked={skillOn(skill.name)}
            onChange={on =>
              run({
                type: 'tree.set-plugin-skill',
                pluginId: plugin.id,
                name: skill.name,
                on,
              })
            }
          />
        ))}
        {plugin.mcpServers.map(server => {
          const switchedOn = serverOn(server.id) && !server.toReview

          function switchServer(on: boolean) {
            run({type: 'tree.set-mcp-server', serverId: server.id, on})
          }

          return (
            <div key={server.id} className="flex flex-col gap-1">
              <Toggle
                label={server.name}
                description={
                  <span className="font-mono text-xs break-all">
                    {whatItRuns(server.transport)}
                  </span>
                }
                checked={switchedOn}
                disabled={server.toReview}
                onChange={switchServer}
              />
              {server.toReview ? (
                <div className="flex flex-wrap items-center gap-2 pl-11 text-sm">
                  <p className="text-muted-foreground">
                    {serverOn(server.id)
                      ? 'It’s new or changed since you added the Plugin, so it stays off until you accept it.'
                      : 'It’s new or changed since you added the Plugin, so it stays off until you accept it and turn it on here.'}
                  </p>
                  <ChangesToReview plugin={plugin} count={1} />
                </div>
              ) : (
                <ServerNotes
                  server={server}
                  switchedOn={switchedOn}
                  onTurnOff={switchedOn ? () => switchServer(false) : null}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
