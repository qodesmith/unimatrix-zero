import type {Report} from '@uz/contract/reports'

import {reportBody, reportTitle} from '@uz/contract/reports'

export function reportText(report: Report): string {
  return `# ${reportTitle(report)}\n\n${reportBody(report)}`
}
