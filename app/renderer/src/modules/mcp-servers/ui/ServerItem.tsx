import type {McpServerDraft} from '@uz/contract/mcp-servers'

import {Fragment} from 'react'

interface ServerItemProps {
  server: McpServerDraft
  note?: string
}

export function ServerItem({server, note}: ServerItemProps) {
  const {transport} = server

  return (
    <li aria-label={server.name} className="flex flex-col gap-1">
      <span className="font-medium">{server.name}</span>
      {transport.type === 'stdio' ? (
        <span className="leading-6">
          Runs the program <Code>{transport.command}</Code>
          {transport.args.length > 0 && ', given'}
          {transport.args.map((arg, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- an argument can repeat, and the list never changes
            <Fragment key={index}>
              {' '}
              <Code>{arg}</Code>
            </Fragment>
          ))}
        </span>
      ) : (
        <span>
          Connects to <Code>{transport.url}</Code>
        </span>
      )}
      {note && <span className="text-muted-foreground">{note}</span>}
    </li>
  )
}

function Code({children}: {children: string}) {
  return (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs break-all">
      {children}
    </code>
  )
}
