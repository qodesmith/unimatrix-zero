import {Group} from '#modules/settings/main'

import {useAppInfo} from '../use-updates'

export function VersionsSection() {
  const app = useAppInfo()

  if (!app) return null

  const {version, shell, programs} = app

  const versions = {
    'Unimatrix Zero': shell === null ? version : `${version} (shell ${shell})`,
    'Claude Code': programs.claude,
    Codex: programs.codex,
    Git: programs.git,
  }

  return (
    <Group legend="Versions">
      <dl className="grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm">
        {Object.entries(versions).map(([name, shown]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="select-text">{shown}</dd>
          </div>
        ))}
      </dl>
    </Group>
  )
}
