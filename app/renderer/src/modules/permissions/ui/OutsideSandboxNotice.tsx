import {useOutsideSandboxNotice} from '../use-outside-sandbox-notice'
import {Notice} from './SandboxNotice'

export function OutsideSandboxNotice() {
  const {body, close} = useOutsideSandboxNotice()

  if (body === null) return null

  return (
    <Notice
      title="Commands can’t run outside the Sandbox here"
      body={body}
      onClose={close}
    />
  )
}
