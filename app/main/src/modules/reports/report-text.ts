import type {Report} from '@uz/contract/reports'

import {reportBody, reportTitle} from '@uz/contract/reports'

/** What Copy gives and "Show exact text" shows: the issue as it'll be filed. */
export function reportText(report: Report): string {
  return `# ${reportTitle(report)}\n\n${reportBody(report)}`
}
