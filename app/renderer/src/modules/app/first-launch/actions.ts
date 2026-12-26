import type {FirstLaunchEvent} from './machine'

interface StartInput {
  createTree: () => Promise<void>
  send: (event: FirstLaunchEvent) => void
}

export async function startChatting({createTree, send}: StartInput) {
  await createTree()
  send({type: 'started'})
}
