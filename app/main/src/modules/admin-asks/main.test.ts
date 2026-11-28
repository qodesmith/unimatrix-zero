import type {AppEvent} from '@uz/contract/events'

import {expect, it} from 'vitest'

import {createAdminAsks} from './main'

const treeId = '11111111-1111-4111-8111-111111111111'
const replyId = '22222222-2222-4222-8222-222222222222'

function setup() {
  const published: AppEvent[] = []
  let next = 0

  const asks = createAdminAsks({
    publish: event => published.push(event),
    newId: () => `ask-${++next}`,
  })

  return {asks, published}
}

function held(command: string, password: string, toolCallId?: string) {
  return {command, password, toolCallId}
}

function answerOf(
  askId: string,
  decision: {answer: 'deny'} | {answer: 'allow'; password: string | null}
) {
  return {
    type: 'reply.answer-admin-ask',
    treeId,
    replyId,
    askId,
    decision,
  } as const
}

const REQUEST = {
  treeId,
  replyId,
  command: 'ifconfig',
  args: ['ifconfig'],
  asksPassword: true,
}

it('puts the card in the Reply, naming the command and whether it wants a password', () => {
  const {asks, published} = setup()
  void asks.ask(REQUEST)

  expect(published).toEqual([
    {
      type: 'ADMIN_ASK_REQUESTED',
      treeId,
      replyId,
      askId: 'ask-1',
      command: 'ifconfig',
      asksPassword: true,
    },
  ])
  expect(asks.waiting()).toHaveLength(1)
})

it('hands the password to the one waiting ask, and says nothing of it in any event', async () => {
  const {asks, published} = setup()
  const result = asks.ask(REQUEST)

  expect(
    asks.answer(answerOf('ask-1', {answer: 'allow', password: 'hunter2'}))
  ).toBe(true)

  await expect(result).resolves.toEqual({allowed: true, password: 'hunter2'})
  expect(JSON.stringify(published)).not.toContain('hunter2')
  expect(published.at(-1)).toMatchObject({
    type: 'ADMIN_ASK_RESOLVED',
    answer: 'allowed',
  })
  expect(asks.waiting()).toEqual([])
})

it('fails the ask on Deny', async () => {
  const {asks} = setup()
  const result = asks.ask(REQUEST)

  asks.answer(answerOf('ask-1', {answer: 'deny'}))

  await expect(result).resolves.toEqual({allowed: false})
})

it('answers false to a card that is gone, so a second answer changes nothing', () => {
  const {asks} = setup()
  void asks.ask(REQUEST)

  expect(asks.answer(answerOf('ask-1', {answer: 'deny'}))).toBe(true)
  expect(asks.answer(answerOf('ask-1', {answer: 'deny'}))).toBe(false)
})

it('fails every ask of a Reply that ends, so no card waits on a command that is gone', async () => {
  const {asks, published} = setup()
  const result = asks.ask(REQUEST)

  asks.replyEnded(replyId)

  await expect(result).resolves.toEqual({allowed: false})
  expect(published.at(-1)).toMatchObject({
    type: 'ADMIN_ASK_RESOLVED',
    answer: 'denied',
  })
})

it('takes the card away, as denied, once the command that asked is gone', async () => {
  const {asks, published} = setup()
  const gone = new AbortController()
  const result = asks.ask({...REQUEST, gone: gone.signal})

  gone.abort()

  await expect(result).resolves.toEqual({allowed: false})
  expect(published.at(-1)).toMatchObject({
    type: 'ADMIN_ASK_RESOLVED',
    answer: 'denied',
  })
  expect(asks.waiting()).toEqual([])
})

it('says a wrong password was given before, when the same command asks again', () => {
  const {asks, published} = setup()
  void asks.ask({...REQUEST, again: true})

  expect(published).toMatchObject([{again: true}])
})

it('answers the first ask of a Reply with the password held from its Approval card, raising no second card', async () => {
  const {asks, published} = setup()
  asks.hold(replyId, held('cd /tmp && uz-admin "ifconfig"', 'hunter2'))

  await expect(asks.ask(REQUEST)).resolves.toEqual({
    allowed: true,
    password: 'hunter2',
  })
  expect(published).toEqual([])

  void asks.ask(REQUEST)
  expect(published).toHaveLength(1)
})

it('raises the card when the held password was wrong, and never tries it twice', () => {
  const {asks, published} = setup()
  asks.hold(replyId, held('cd /tmp && uz-admin "ifconfig"', 'wrong'))
  void asks.ask({...REQUEST, again: true})

  expect(published).toMatchObject([{type: 'ADMIN_ASK_REQUESTED', again: true}])

  void asks.ask(REQUEST)
  expect(published).toHaveLength(2)
})

it('drops a held password once the command it was given for ends, or the Reply does', () => {
  const {asks, published} = setup()

  asks.hold(
    replyId,
    held('cd /tmp && uz-admin "ifconfig"', 'hunter2', 'call-1')
  )
  asks.commandEnded(replyId, 'call-1')
  void asks.ask(REQUEST)
  expect(published).toHaveLength(1)

  asks.hold(replyId, held('cd /tmp && uz-admin "ifconfig"', 'hunter2'))
  asks.replyEnded(replyId)
  void asks.ask(REQUEST)
  expect(
    published.filter(({type}) => type === 'ADMIN_ASK_REQUESTED')
  ).toHaveLength(2)
})

it('keeps a held password past another command of the Reply ending', async () => {
  const {asks} = setup()

  asks.hold(
    replyId,
    held('cd /tmp && uz-admin "ifconfig"', 'hunter2', 'call-1')
  )
  asks.commandEnded(replyId, 'call-2')

  await expect(asks.ask(REQUEST)).resolves.toEqual({
    allowed: true,
    password: 'hunter2',
  })
})

it('drops a held password with no tool call once any command of the Reply ends', () => {
  const {asks, published} = setup()

  asks.hold(replyId, held('cd /tmp && uz-admin "ifconfig"', 'hunter2'))
  asks.commandEnded(replyId, 'call-2')
  void asks.ask(REQUEST)

  expect(published).toMatchObject([{type: 'ADMIN_ASK_REQUESTED'}])
})

it('answers a uz-admin call the allowed command starts, past one it only names', async () => {
  for (const allowed of [
    'echo uz-admin ifconfig; uz-admin ifconfig',
    'echo hi\nuz-admin ifconfig',
    'uz-admin ifconfig > /tmp/out',
    'uz-admin "ifconfig"',
  ]) {
    const {asks} = setup()

    asks.hold(replyId, held(allowed, 'hunter2'))

    await expect(asks.ask(REQUEST)).resolves.toEqual({
      allowed: true,
      password: 'hunter2',
    })
  }
})

it('keeps a held password from a command the user didn’t allow, which gets a card of its own', () => {
  for (const allowed of [
    'uz-admin whoami',
    'uz-admin ifconfig-all',
    'uz-admin ifconfig -a',
    'echo ifconfig',
    'xuz-admin ifconfig',
    'echo uz-admin ifconfig',
    'uz-admin echo "x; uz-admin ifconfig"',
  ]) {
    const {asks, published} = setup()

    asks.hold(replyId, held(allowed, 'hunter2'))
    void asks.ask(REQUEST)

    expect(published).toMatchObject([{type: 'ADMIN_ASK_REQUESTED'}])
  }
})

it('tells one quoted argument from two words, as sh does', async () => {
  const {asks, published} = setup()
  const twoWords = {...REQUEST, command: 'rm a b', args: ['rm', 'a', 'b']}

  asks.hold(replyId, held('uz-admin rm "a b"', 'hunter2'))
  void asks.ask(twoWords)

  expect(published).toMatchObject([{type: 'ADMIN_ASK_REQUESTED'}])

  await expect(
    asks.ask({...REQUEST, command: 'rm "a b"', args: ['rm', 'a b']})
  ).resolves.toEqual({allowed: true, password: 'hunter2'})
})
