import type {Update} from '@uz/contract/updates'

import {bridge, Refusal} from '#modules/bridge/main'
import {
  Group,
  Toggle,
  useSettings,
  useUpdateSettings,
} from '#modules/settings/main'
import {Button} from '#shadcn/ui/button'
import {DOWNLOAD_PAGE, releasePageOf} from '@uz/contract/updates'
import {useState} from 'react'

import {useUpdate} from '../use-updates'
import {updateFailedWords} from '../words'
import {ExternalLink} from './ExternalLink'
import {UpdateButton} from './UpdateButton'

type Check =
  | {status: 'idle'}
  | {status: 'checking'}
  | {status: 'up-to-date'}
  | {status: 'refused'; message: string}

export function UpdatesSection() {
  const {state} = useUpdate()
  const updateChecks = useSettings(settings => settings.updateChecks)
  const updateSettings = useUpdateSettings()
  const [check, setCheck] = useState<Check>({status: 'idle'})

  async function checkNow() {
    setCheck({status: 'checking'})
    const outcome = await bridge().send({type: 'updates.check'})

    if (!outcome.ok) {
      setCheck({status: 'refused', message: outcome.error.message})

      return
    }

    setCheck({status: outcome.value.found ? 'idle' : 'up-to-date'})
  }

  return (
    <Group legend="Updates">
      <Toggle
        label="Check for updates"
        description="When the app opens, and every few hours. Nothing downloads until you click Download."
        checked={updateChecks}
        onChange={checked => void updateSettings({updateChecks: checked})}
      />
      {state.status === 'none' ? (
        <>
          <div>
            <Button
              variant="outline"
              disabled={check.status === 'checking'}
              onClick={() => void checkNow()}
            >
              Check now
            </Button>
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {check.status === 'checking' && 'Checking…'}
            {check.status === 'up-to-date' && 'You have the latest version.'}
          </p>
          <Refusal error={check.status === 'refused' ? check.message : null} />
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="status">
            <Words update={state} />
          </p>
          <UpdateButton size="sm" />
        </div>
      )}
    </Group>
  )
}

function Words({update}: {update: Exclude<Update, {status: 'none'}>}) {
  if (update.status !== 'failed') {
    return (
      <>
        Version {update.version} is{' '}
        {update.status === 'ready' ? 'ready' : 'available'}.{' '}
        <ExternalLink href={releasePageOf(update.version)}>
          What’s new
        </ExternalLink>
      </>
    )
  }

  if (update.failure.reason === 'unverified') {
    return (
      <>
        This update couldn’t be verified. Reinstall from{' '}
        <ExternalLink href={DOWNLOAD_PAGE}>unimatrixzero.dev</ExternalLink>.
      </>
    )
  }

  const {headline, detail} = updateFailedWords(update.failure)

  return `${headline} ${detail}`
}
