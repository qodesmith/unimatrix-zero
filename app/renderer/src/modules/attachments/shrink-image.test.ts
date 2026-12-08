import {expect, it} from 'vitest'

import {shrunkImage} from './shrink-image'

it('leaves alone a file that says it is an image and can’t be decoded', async () => {
  const broken = new File(['Not an image'], 'broken.png', {type: 'image/png'})

  expect(await shrunkImage(broken)).toBeUndefined()
})
