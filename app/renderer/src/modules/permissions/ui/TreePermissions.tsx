import type {TreeModeChoice} from '../tree-mode'
import type {ApprovalGrant} from '@uz/contract/permissions'
import type {Tree} from '@uz/contract/trees'

import {Refusal, useCommand} from '#modules/bridge/main'
import {useMcpServerName} from '#modules/mcp-servers/main'
import {Choice} from '#modules/settings/main'
import {Button} from '#shadcn/ui/button'
import {useId} from 'react'

import {useTreeMode} from '../tree-mode'
import {useSandboxNotice} from '../use-sandbox-notice'
import {SandboxLine, SandboxNotice} from './SandboxNotice'

interface TreePermissionsProps {
  tree: Pick<Tree, 'id' | 'permissionMode' | 'grants'>
}

export function TreePermissions({tree}: TreePermissionsProps) {
  const mode = useTreeMode(tree.id, tree.permissionMode)
  const sandbox = useSandboxNotice()

  async function pick(choice: TreeModeChoice) {
    const chosen = await mode.choose(choice)

    if (chosen !== null) sandbox.chosen(chosen)
  }

  return (
    <>
      <div className="flex flex-col gap-3">
        <Choice
          legend="Permission mode"
          reachNote="Applies to this Tree from its next Reply."
          value={mode.choice}
          options={mode.choices}
          onChange={choice => void pick(choice)}
        />
        <SandboxLine line={sandbox.lineFor(mode.effective)} />
        <Refusal error={mode.error} />
      </div>
      {sandbox.notice && (
        <SandboxNotice words={sandbox.notice} onClose={sandbox.close} />
      )}
      <TreeGrants treeId={tree.id} grants={tree.grants} />
    </>
  )
}

function Code({children}: {children: string}) {
  return (
    <code className="rounded bg-muted px-1 font-mono text-xs break-all">
      {children}
    </code>
  )
}

function GrantText({grant}: {grant: ApprovalGrant}) {
  const serverName = useMcpServerName()

  switch (grant.kind) {
    case 'edits-in-tree':
      return <>Edit any of this Tree’s files</>
    case 'edit':
      return (
        <>
          Edit <Code>{grant.path}</Code>
        </>
      )
    case 'command':
      return (
        <>
          Run <Code>{grant.command}</Code>
          {grant.outsideSandbox && ' outside the Sandbox'}
        </>
      )
    case 'host':
      return <>Connect to {grant.host}</>
    case 'mcp-tool':
      return (
        <>
          Use {grant.tool} from {serverName(grant.server)}
        </>
      )
    case 'tool':
      return <>Use {grant.name}</>
    default:
      throw new Error('Unknown grant.')
  }
}

function TreeGrants({
  treeId,
  grants,
}: {
  treeId: string
  grants: readonly ApprovalGrant[]
}) {
  const headingId = useId()
  const revoke = useCommand()

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-sm font-medium">
        Always allowed in this Tree
      </h3>
      {grants.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing yet. Answering “Always allow in this Tree” on an approval card
          adds it here.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {grants.map(grant => (
            <li
              key={JSON.stringify(grant)}
              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
            >
              <span className="min-w-0">
                <GrantText grant={grant} />
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void revoke.run({type: 'tree.revoke-grant', treeId, grant})
                }
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Refusal error={revoke.error} />
    </section>
  )
}
