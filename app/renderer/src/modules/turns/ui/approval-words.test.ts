import type {ApprovalAction} from '@uz/contract/permissions'

import {expect, it} from 'vitest'

import {landsOutsideTree, whatItCouldReach, whatItDoes} from './approval-words'

function byId(id: string) {
  return id
}

it.each([
  [{kind: 'host', host: 'example.com'}, 'connect to example.com'],
  [
    {kind: 'mcp-tool', server: 'github', tool: 'create_issue'},
    'use create_issue from github',
  ],
  [
    {kind: 'edit', paths: ['/Users/sam/.zshrc'], inTreeFiles: false},
    'edit /Users/sam/.zshrc',
  ],
] satisfies [ApprovalAction, string][])(
  'says what the AI wants to do, and that it lands outside the conversation: %o',
  (action, words) => {
    expect(whatItDoes(action, byId)).toBe(words)
    expect(landsOutsideTree(action)).toBe(true)
  }
)

it('leaves your whole computer and saved logins out of what a command outside the Sandbox could reach when the credential folders stay denied there', () => {
  const action: ApprovalAction = {
    kind: 'command',
    command: 'rm -rf build',
    outsideSandbox: true,
    credentialsDenied: true,
  }

  expect(whatItDoes(action, byId)).toBe('run this command outside the Sandbox')
  expect(whatItCouldReach(action)).toBe(
    'Outside the Sandbox, it could read and change your files and reach the internet.'
  )
})

it('says what a connection lets a command inside the Sandbox do, which a web fetch leaves out', () => {
  expect(
    whatItCouldReach({kind: 'host', host: 'example.com', fromCommand: true})
  ).toBe(
    'A command wants this connection. With it, the command could send your files to example.com and download from there.'
  )
  expect(whatItCouldReach({kind: 'host', host: 'docs.example.com'})).toBeNull()
})

it('names the file an edit inside the Tree’s files would change, and leaves out the outside line', () => {
  const action: ApprovalAction = {
    kind: 'edit',
    paths: ['/trees/one/notes/plan.md', '/trees/one/todo.md'],
    inTreeFiles: true,
  }

  expect(whatItDoes(action, byId)).toBe('edit plan.md and todo.md')
  expect(landsOutsideTree(action)).toBe(false)
})
