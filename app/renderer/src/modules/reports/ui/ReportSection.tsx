import {Group} from '#modules/settings/main'
import {FieldDescription} from '#shadcn/ui/field'

import {ReportProblemButton} from './ReportProblemButton'

/** Settings → Updates & About, for a problem the app didn't catch. */
export function ReportSection() {
  return (
    <Group
      legend="Report a problem"
      reachNote="Tell us what went wrong. You see exactly what’s sent before you send it."
    >
      <div>
        <ReportProblemButton
          reportFor={{kind: 'something-else'}}
          variant="outline"
        />
      </div>
      <FieldDescription>
        Reports go to a GitHub issue. The app keeps no copy beyond Diagnostics,
        and the relay keeps nothing.
      </FieldDescription>
    </Group>
  )
}
