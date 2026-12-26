import type {CommandOutcome, CommandType} from '@uz/contract/commands'

import {fakeBridge} from '#modules/test-main/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {DiagnosticsSection} from './DiagnosticsSection'

async function renderSection(
  outcomes: {[T in CommandType]?: CommandOutcome<T>[]} = {}
) {
  const done = {ok: true, value: {}} as const

  const main = fakeBridge({
    answers: {
      'diagnostics.copy': () => outcomes['diagnostics.copy']?.shift() ?? done,
      'diagnostics.export': () =>
        outcomes['diagnostics.export']?.shift() ?? {
          ok: true,
          value: {saved: true},
        },
      'diagnostics.clear': () => outcomes['diagnostics.clear']?.shift() ?? done,
    },
  })

  globalThis.window.uz = main
  await render(<DiagnosticsSection />)

  return main.sent
}

function button(name: string) {
  return page.getByRole('button', {name})
}

it('has main copy, export and clear Diagnostics, saying Copied, Saved and Cleared, and nothing for a canceled Export', async () => {
  const sent = await renderSection({
    'diagnostics.export': [
      {ok: true, value: {saved: false}},
      {ok: true, value: {saved: true}},
    ],
  })

  const said = page.getByRole('status')

  await button('Copy diagnostics').click()
  await expect.element(said).toHaveTextContent('Copied')

  await button('Export diagnostics…').click()
  await expect.element(said).toBeEmptyDOMElement()

  await button('Export diagnostics…').click()
  await expect.element(said).toHaveTextContent('Saved')

  await button('Clear diagnostics').click()
  await expect.element(said).toHaveTextContent('Cleared')

  expect(sent).toEqual([
    {type: 'diagnostics.copy'},
    {type: 'diagnostics.export'},
    {type: 'diagnostics.export'},
    {type: 'diagnostics.clear'},
  ])
})

it('shows main’s words when it refuses, in place of the last action’s note', async () => {
  await renderSection({
    'diagnostics.clear': [
      {
        ok: false,
        error: {
          code: 'handler-failed',
          message:
            'Diagnostics couldn’t be cleared. Quit Unimatrix Zero, open it again, and try once more.',
        },
      },
    ],
  })

  await button('Copy diagnostics').click()
  await expect.element(page.getByRole('status')).toHaveTextContent('Copied')

  await button('Clear diagnostics').click()
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(
      'Diagnostics couldn’t be cleared. Quit Unimatrix Zero, open it again, and try once more.'
    )
  await expect.element(page.getByRole('status')).toBeEmptyDOMElement()
})
