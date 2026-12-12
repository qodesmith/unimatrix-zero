import type {ApprovalItem, ReviewDecision} from '../live-approvals'
import type {ApprovalAction} from '@uz/contract/permissions'
import type {ApprovalAnswer, Subagent} from '@uz/contract/turns'

import {Refusal, useCommand} from '#modules/bridge/main'
import {useMcpServerName} from '#modules/mcp-servers/main'
import {Badge, badgeVariants} from '#shadcn/ui/badge'
import {Button} from '#shadcn/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#shadcn/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#shadcn/ui/collapsible'
import {subagentName} from '@uz/contract/turns'
import {cn} from 'cn'
import {ChevronRightIcon} from 'lucide-react'
import {useState} from 'react'

import {landsOutsideTree, whatItCouldReach, whatItDoes} from './approval-words'
import {PasswordField} from './PasswordField'

type CardItem = Extract<ApprovalItem, {kind: 'card'}>

type ReviewItem = Extract<ApprovalItem, {kind: 'review'}>

function CommandText({action}: {action: ApprovalAction}) {
  if (action.kind !== 'command') return null

  return (
    <pre className="overflow-x-auto rounded-md bg-muted px-2 py-1 text-xs whitespace-pre-wrap">
      {action.command}
    </pre>
  )
}

function WhatItReaches({action}: {action: ApprovalAction}) {
  const reach = whatItCouldReach(action)

  return reach === null ? null : (
    <p className="text-xs text-muted-foreground">{reach}</p>
  )
}

const ANSWERS: {answer: ApprovalAnswer; label: string}[] = [
  {answer: 'allow-once', label: 'Allow once'},
  {answer: 'always-allow', label: 'Always allow in this Tree'},
  {answer: 'deny', label: 'Deny'},
]

const BUTTON_VARIANT = {
  'allow-once': 'default',
  'always-allow': 'outline',
  deny: 'destructive',
} as const

function AskingCard({
  treeId,
  replyId,
  subagents,
  card,
}: {
  treeId: string
  replyId: string
  subagents: Subagent[]
  card: CardItem
}) {
  const {action, subagentId} = card

  const askedBy =
    subagentId === null ? null : subagentName(subagents, subagentId)

  const command = useCommand()
  const serverName = useMcpServerName()
  // Stays held once main takes the answer, until APPROVAL_RESOLVED replaces the card.
  const [answering, setAnswering] = useState(false)
  const asksPassword = action.kind === 'command' && action.asksAdminPassword
  // The only place the password is kept, and only until it is sent.
  const [password, setPassword] = useState('')

  async function answer(chosen: ApprovalAnswer) {
    const adminPassword = asksPassword && chosen !== 'deny' ? password : null

    setPassword('')
    setAnswering(true)

    const taken = await command.run({
      type: 'reply.answer-approval',
      treeId,
      replyId,
      approvalId: card.id,
      answer: chosen,
      ...(adminPassword !== null && {adminPassword}),
    })

    if (!taken) setAnswering(false)
  }

  return (
    <Card
      size="sm"
      role="group"
      aria-label="Approval card"
      // Inset: the Reply's scroll box clips a ring drawn outside the card.
      className="ring-0 inset-ring inset-ring-primary/50"
    >
      <CardHeader>
        {subagentId !== null && (
          <CardDescription className="text-xs">
            {askedBy === null
              ? 'Asked by a Subagent'
              : `Asked by a Subagent: ${askedBy}`}
          </CardDescription>
        )}
        <CardTitle>The AI wants to {whatItDoes(action, serverName)}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <CommandText action={action} />
        <WhatItReaches action={action} />
        {asksPassword && (
          <>
            <p className="text-xs text-muted-foreground">
              It asks for full control of your computer, so it could change or
              delete anything on it.
            </p>
            <PasswordField
              value={password}
              disabled={answering}
              onChange={setPassword}
            />
          </>
        )}
        {landsOutsideTree(action) && (
          <p className="text-xs text-muted-foreground">
            This happens outside the conversation, so other Branches will see it
            too.
          </p>
        )}
        <Refusal error={command.error} />
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {ANSWERS.map(({answer: one, label}) => (
          <Button
            key={one}
            size="sm"
            variant={BUTTON_VARIANT[one]}
            disabled={
              answering || (asksPassword && one !== 'deny' && password === '')
            }
            onClick={() => void answer(one)}
          >
            {label}
          </Button>
        ))}
      </CardFooter>
    </Card>
  )
}

const ALLOWED = 'border-transparent bg-success/10 text-success'

export function AnswerChip({allowed, what}: {allowed: boolean; what: string}) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <Badge
        variant={allowed ? 'outline' : 'destructive'}
        className={cn(allowed && ALLOWED)}
      >
        {allowed ? '✓ allowed' : '✕ denied'}
      </Badge>
      <span className="truncate">{what}</span>
    </div>
  )
}

function AnsweredChip({card}: {card: CardItem}) {
  const serverName = useMcpServerName()

  return (
    <AnswerChip
      allowed={card.answer !== 'deny'}
      what={whatItDoes(card.action, serverName)}
    />
  )
}

function shownReason({decision, reason}: ReviewDecision) {
  return decision === 'unanswered' ? "Reviewer didn't answer" : reason
}

function ReviewChip({
  action,
  decision,
}: {
  action: ApprovalAction
  decision: ReviewDecision
}) {
  const approved = decision.decision === 'approved'
  const reason = shownReason(decision)
  const serverName = useMcpServerName()

  return (
    <Collapsible className="flex flex-col gap-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <CollapsibleTrigger
          className={cn(
            badgeVariants({variant: approved ? 'outline' : 'destructive'}),
            'group/review-trigger cursor-pointer',
            approved && ALLOWED
          )}
        >
          <ChevronRightIcon className="transition-transform group-aria-expanded/review-trigger:rotate-90" />
          {approved ? '✓ approved by reviewer' : '✕ declined by reviewer'}
        </CollapsibleTrigger>
        {!approved && reason !== null && <span>{reason}</span>}
      </div>
      <CollapsibleContent keepMounted className="flex flex-col gap-1 pl-2">
        <p>The AI wanted to {whatItDoes(action, serverName)}</p>
        <CommandText action={action} />
        {approved && reason !== null && <p>{reason}</p>}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ReviewView({review}: {review: ReviewItem}) {
  const serverName = useMcpServerName()

  if (review.decision === null) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Reviewing…</span>
        <span className="truncate">
          {whatItDoes(review.action, serverName)}
        </span>
      </p>
    )
  }

  return <ReviewChip action={review.action} decision={review.decision} />
}

export function ApprovalView({
  treeId,
  replyId,
  subagents,
  item,
}: {
  treeId: string
  replyId: string
  /** The Reply's rows, which name the Subagent asking. */
  subagents: Subagent[]
  item: ApprovalItem
}) {
  if (item.kind === 'review') return <ReviewView review={item} />

  return item.answer === null ? (
    <AskingCard
      treeId={treeId}
      replyId={replyId}
      subagents={subagents}
      card={item}
    />
  ) : (
    <AnsweredChip card={item} />
  )
}
