import path from 'node:path'

/**
 * What each lens may find. A finding outside its lens's list is refused, so
 * two lenses rarely raise the same problem.
 */
export const LENSES = {
  correctness: [
    'wrong-result',
    'missed-case',
    'broken-promise',
    'lost-failure',
    'race',
    'data-loss',
    'untrusted-data',
    'secret-leak',
    'safeguard-gap',
    'provider-assumption',
    'weak-test',
  ],
  design: [
    'wrong-home',
    'leaky-module',
    'reinvented',
    'needless-complexity',
    'rule-break',
    'adr-conflict',
    'glossary-drift',
  ],
  interface: [
    'misplaced-state',
    'copied-state',
    'needless-effect',
    'component-shape',
    'stock-part-bypassed',
    'missing-feedback',
    'dead-end',
  ],
  performance: [
    'blocked-process',
    'chatty-ipc',
    'excess-render',
    'unbounded-work',
    'slow-query',
    'heavy-load',
    'resource-leak',
  ],
  accessibility: [
    'lost-focus',
    'no-keyboard-path',
    'wrong-semantics',
    'missing-name',
    'silent-change',
    'color-alone',
    'low-contrast',
    'ignored-motion-setting',
  ],
} as const satisfies Record<string, readonly [string, ...string[]]>

export type Lens = keyof typeof LENSES

export type Category = (typeof LENSES)[Lens][number]

/** Findings that are only as good as the written rule they cite. */
export const RULE_CATEGORIES: ReadonlySet<string> = new Set<Category>([
  'rule-break',
  'adr-conflict',
  'glossary-drift',
])

function isTest(file: string) {
  return /\.test\.tsx?$/.test(file)
}

function runsInTheApp(file: string) {
  return (
    ['app/*/src/**', 'shell/src/**', 'shared/*/src/**'].some(pattern =>
      path.matchesGlob(file, pattern)
    ) && !isTest(file)
  )
}

function drawsTheWindow(file: string) {
  return (
    file.startsWith('app/renderer/src/') &&
    /\.(?:tsx|css)$/.test(file) &&
    !isTest(file)
  )
}

function holdsRendererState(file: string) {
  return (
    file.startsWith('app/renderer/src/') &&
    file.endsWith('.ts') &&
    !isTest(file)
  )
}

/** The lenses the changed files call for: every run costs usage. */
export function lensesFor(files: readonly string[]): Lens[] {
  const lenses: Lens[] = ['correctness', 'design']

  if (files.some(file => drawsTheWindow(file) || holdsRendererState(file))) {
    lenses.push('interface')
  }

  if (files.some(runsInTheApp)) lenses.push('performance')

  if (files.some(drawsTheWindow)) lenses.push('accessibility')

  return lenses
}
