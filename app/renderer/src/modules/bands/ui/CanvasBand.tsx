import {
  useConnectionActions,
  useConnectionsState,
} from '#modules/connections/main'
import {useOnline} from '#modules/online/main'
import {ReportProblemButton} from '#modules/reports/main'
import {useSettingsSheet} from '#modules/settings/main'
import {Button} from '#shadcn/ui/button'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {cn} from 'cn'
import {XIcon} from 'lucide-react'

import {bandOf, wordsOf} from '../bands'
import {useCrash} from '../use-crash'
import {useDisk} from '../use-disk'

export function CanvasBand() {
  const statuses = useConnectionsState(state => state.statuses)
  const connections = useConnectionActions()
  const disk = useDisk()
  const crash = useCrash()
  const settingsSheet = useSettingsSheet()

  const band = bandOf(useOnline(), statuses, disk.state, crash.state)

  if (!band) return null

  const {headline, detail, warns, downloadAgain, report} = wordsOf(band)
  const isDisk = band.kind === 'low-disk' || band.kind === 'critical-disk'

  return (
    <div
      className={cn(
        'absolute inset-x-0 top-0 z-40 flex items-center gap-3 border-b bg-background px-4 py-1.5 text-xs shadow-sm',
        warns && 'border-warning/50'
      )}
    >
      <p role="status" className="min-w-0 flex-1">
        <span className="font-medium">{headline}</span>{' '}
        <span className="text-muted-foreground">{detail}</span>
      </p>
      {band.kind === 'signed-out' && (
        <Button
          size="xs"
          onClick={() => void connections.openSignInAgain(band.provider)}
        >
          Sign in again
        </Button>
      )}
      {downloadAgain !== null && (
        <Button
          size="xs"
          onClick={() => void connections.downloadAgain(downloadAgain)}
        >
          Download {PROVIDER_NAMES[downloadAgain]} again
        </Button>
      )}
      {report !== null && <ReportProblemButton reportFor={report} size="xs" />}
      {isDisk && (
        <Button
          variant="link"
          size="xs"
          onClick={() => settingsSheet.show('Storage')}
        >
          See what’s using space →
        </Button>
      )}
      {(band.kind === 'low-disk' || band.kind === 'crash') && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Dismiss"
          onClick={band.kind === 'crash' ? crash.dismiss : disk.dismissLow}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}
