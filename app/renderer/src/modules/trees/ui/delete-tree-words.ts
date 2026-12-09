export function deleteTreeWords(count: number, linkedFolder: boolean) {
  const one = count === 1

  const folder = one
    ? ' The linked folder stays where it is, untouched.'
    : ' Linked folders stay where they are, untouched.'

  return {
    title: one ? 'Delete Tree?' : `Delete ${count} Trees?`,
    description: `${one ? 'This Tree' : `These ${count} Trees`} will be permanently deleted. This can’t be undone.${linkedFolder ? folder : ''}`,
  }
}
