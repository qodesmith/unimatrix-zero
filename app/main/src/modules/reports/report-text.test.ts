import type {Report} from '@uz/contract/reports'

import {fingerprintOf} from '@uz/contract/diagnostics'
import {reportBody, reportTitle} from '@uz/contract/reports'
import {describe, expect, it} from 'vitest'

import {reportText} from './report-text'

function report(fields: Partial<Report> = {}): Report {
  const error = {
    process: 'main' as const,
    fatal: false,
    exit: null,
    errorClass: 'TypeError',
    code: null,
    causes: [],
    frames: [
      {
        module: 'main/dist/modules/trees/main.js',
        function: 'readTree',
        line: 3,
        column: 9,
      },
    ],
  }

  return {
    id: '0193b3c8-7d1a-7000-8000-000000000001',
    appVersion: '1.2.0',
    shellGeneration: 3,
    electronVersion: '39.0.0',
    platform: 'darwin',
    arch: 'arm64',
    provider: null,
    vendorVersion: null,
    group: 'chat',
    lastCommand: 'tree.open',
    error: {...error, fingerprint: fingerprintOf(error)},
    description: null,
    settings: 'not-recorded',
    tree: 'not-recorded',
    ...fields,
  }
}

describe('reportText', () => {
  it('is the issue’s body under its title', () => {
    const sent = report({description: 'It froze after I opened a Tree.'})

    expect(reportText(sent)).toBe(
      `# ${reportTitle(sent)}\n\n${reportBody(sent)}`
    )
  })
})
