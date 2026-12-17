import type {Report} from '@uz/contract/reports'

import {fingerprintOf} from '@uz/contract/diagnostics'
import {reportBody, reportTitle} from '@uz/contract/reports'
import {describe, expect, it} from 'vitest'

import {prefilledIssueLink, reportText} from './report-text'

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
    electronVersion: '39.0.0',
    platform: 'darwin',
    arch: 'arm64',
    provider: null,
    vendorVersion: null,
    group: 'chat',
    lastCommand: 'tree.open',
    error: {...error, fingerprint: fingerprintOf(error)},
    description: null,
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

describe('prefilledIssueLink', () => {
  it('opens a new issue in the repo with the title and body filled in', () => {
    const sent = report()
    const url = new URL(prefilledIssueLink(sent, 'owner/repo'))

    expect(url.origin + url.pathname).toBe(
      'https://github.com/owner/repo/issues/new'
    )
    expect(url.searchParams.get('title')).toBe(reportTitle(sent))
    expect(url.searchParams.get('body')).toBe(reportBody(sent))
  })

  it('asks for the copied text instead when the body would make the link too long', () => {
    const url = new URL(
      prefilledIssueLink(report({description: 'ü'.repeat(2000)}), 'owner/repo')
    )

    expect(url.searchParams.get('body')).toBe(
      'Paste the report you copied from Unimatrix Zero here.'
    )
  })
})
