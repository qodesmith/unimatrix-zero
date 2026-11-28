import type {AdminAskItem} from '../live-admin-asks'
import type {Command} from '@uz/contract/commands'

import {Refusal, useCommand} from '#modules/bridge/main'
import {Button} from '#shadcn/ui/button'
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#shadcn/ui/card'
import {useId, useState} from 'react'

import {AnswerChip} from './ApprovalView'
import {PasswordField} from './PasswordField'

type Decision = Extract<Command, {type: 'reply.answer-admin-ask'}>['decision']

function AskingCard({
  treeId,
  replyId,
  ask,
}: {
  treeId: string
  replyId: string
  ask: AdminAskItem
}) {
  const {command: adminCommand, asksPassword} = ask
  const command = useCommand()
  const formId = useId()
  // The only place the password is kept, and only until it is sent.
  const [password, setPassword] = useState('')
  // Stays held once main takes the answer, until ADMIN_ASK_RESOLVED replaces the card.
  const [answering, setAnswering] = useState(false)

  async function answer(decision: Decision) {
    setPassword('')
    setAnswering(true)

    const taken = await command.run({
      type: 'reply.answer-admin-ask',
      treeId,
      replyId,
      askId: ask.id,
      decision,
    })

    if (!taken) setAnswering(false)
  }

  return (
    <Card
      size="sm"
      role="group"
      aria-label="Admin command card"
      // Inset: the Reply's scroll box clips a ring drawn outside the card.
      className="ring-0 inset-ring inset-ring-primary/50"
    >
      <CardHeader>
        <CardTitle>
          The AI wants to run this command with full control of your computer
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form
          id={formId}
          className="flex flex-col gap-2"
          onSubmit={event => {
            event.preventDefault()
            void answer({
              answer: 'allow',
              password: asksPassword ? password : null,
            })
          }}
        >
          <pre className="overflow-x-auto rounded-md bg-muted px-2 py-1 text-xs whitespace-pre-wrap">
            {adminCommand}
          </pre>
          <p className="text-xs text-muted-foreground">
            With full control, it could change or delete anything on this
            computer.
          </p>
          {ask.again && (
            <p className="text-xs text-destructive">
              That password wasn’t right. Try again.
            </p>
          )}
          {asksPassword ? (
            <PasswordField
              value={password}
              disabled={answering}
              onChange={setPassword}
            />
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Windows will ask you to confirm next.
              </p>
              <p className="text-xs text-muted-foreground">
                If Windows asks for an administrator’s password, the command
                runs as that administrator and may not reach your own files and
                settings.
              </p>
            </>
          )}
          <Refusal error={command.error} />
        </form>
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <Button
          type="submit"
          form={formId}
          size="sm"
          disabled={answering || (asksPassword && password === '')}
        >
          Allow
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={answering}
          onClick={() => void answer({answer: 'deny'})}
        >
          Deny
        </Button>
      </CardFooter>
    </Card>
  )
}

export function AdminAskView({
  treeId,
  replyId,
  ask,
}: {
  treeId: string
  replyId: string
  ask: AdminAskItem
}) {
  return ask.answer === null ? (
    <AskingCard treeId={treeId} replyId={replyId} ask={ask} />
  ) : (
    <AnswerChip
      allowed={ask.answer === 'allowed'}
      what={`run with full control: ${ask.command}`}
    />
  )
}
