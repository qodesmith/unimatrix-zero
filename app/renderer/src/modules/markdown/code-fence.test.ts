import {expect, it} from 'vitest'

import {codeFence} from './code-fence'

it('fences code holding a run of four backticks with five, so the code shows whole', () => {
  const text = 'const doc = `\n````\n```\n`\nlast()'

  expect(codeFence('ts', text)).toBe(`\`\`\`\`\`ts\n${text}\n\`\`\`\`\``)
})
