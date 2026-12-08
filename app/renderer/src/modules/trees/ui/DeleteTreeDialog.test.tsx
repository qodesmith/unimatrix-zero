import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {DeleteTreeDialog} from './DeleteTreeDialog'

it('shows how many Trees it deletes, and that their linked folders stay', async () => {
  await render(
    <DeleteTreeDialog
      open
      count={3}
      linkedFolder
      onCancel={() => {}}
      onConfirm={() => {}}
    />
  )

  await expect
    .element(page.getByRole('alertdialog', {name: 'Delete 3 Trees?'}))
    .toHaveAccessibleDescription(
      'These 3 Trees will be permanently deleted. This can’t be undone. Linked folders stay where they are, untouched.'
    )
})
