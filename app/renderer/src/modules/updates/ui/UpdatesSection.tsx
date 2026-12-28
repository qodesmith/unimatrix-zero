import type {CheckState} from '../check/machine'
import type {Update, UpdateFailure} from '@uz/contract/updates'

import {bridge, Refusal} from '#modules/bridge/main'
import {
  Group,
  Toggle,
  useSettings,
  useUpdateSettings,
} from '#modules/settings/main'
import {useStateMachine} from '#modules/state-machine/main'
import {Button} from '#shadcn/ui/button'

import {checkTransition, initialCheck} from '../check/machine'
import {useUpdate} from '../use-updates'
import {releasePageOf, updateFailedWords} from '../words'
import {DownloadPageLink, ExternalLink} from './ExternalLink'
import {UpdateButton} from './UpdateButton'

export function UpdatesSection() {
  const {state} = useUpdate()
  const updateChecks = useSettings(settings => settings.updateChecks)
  const updateSettings = useUpdateSettings()

  const [check, send] = useStateMachine({
    transition: checkTransition,
    initial: initialCheck,
  })

  async function checkNow() {
    send({type: 'asked'})
    const outcome = await bridge().send({type: 'updates.check'})

    send(
      outcome.ok
        ? {type: 'answered', outcome: outcome.value.outcome}
        : {type: 'refused', message: outcome.error.message}
    )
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
            <CheckWords check={check} />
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

function CheckWords({check}: {check: CheckState}) {
  switch (check.status) {
    case 'idle':
    case 'refused':
      return null
    case 'checking':
      return 'Checking…'
    case 'up-to-date':
      return 'You have the latest version.'
    case 'needs-reinstall':
      return (
        <>
          A newer version is out, but this install can’t update to it. Get it
          from <DownloadPageLink />.
        </>
      )
    default:
      throw new Error('Unknown check state.')
  }
}

function Words({update}: {update: Exclude<Update, {status: 'none'}>}) {
  switch (update.status) {
    case 'available':
      return <Version version={update.version} state="is available" />
    case 'downloading':
      return <Version version={update.version} state="is on its way" />
    case 'ready':
      return <Version version={update.version} state="is ready" />
    case 'failed':
      return <Failed failure={update.failure} />
    default:
      throw new Error('Unknown update state.')
  }
}

function Version({version, state}: {version: string; state: string}) {
  return (
    <>
      Version {version} {state}.{' '}
      <ExternalLink href={releasePageOf(version)}>What’s new</ExternalLink>
    </>
  )
}

function Failed({failure}: {failure: UpdateFailure}) {
  if (failure.reason === 'unverified') {
    return (
      <>
        This update couldn’t be verified. Reinstall from <DownloadPageLink />.
      </>
    )
  }

  const {headline, detail} = updateFailedWords(failure)

  return `${headline} ${detail}`
}
