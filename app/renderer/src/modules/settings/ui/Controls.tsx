import type {ReactNode} from 'react'

import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '#shadcn/ui/field'
import {RadioGroup, RadioGroupItem} from '#shadcn/ui/radio-group'
import {Switch} from '#shadcn/ui/switch'
import {cn} from 'cn'
import {useId} from 'react'

interface GroupProps {
  legend: string
  legendId?: string
  reachNote?: string
  children: ReactNode
}

export function Group({legend, legendId, reachNote, children}: GroupProps) {
  const reachNoteId = useId()

  return (
    <FieldSet
      className="gap-2"
      aria-describedby={reachNote === undefined ? undefined : reachNoteId}
    >
      <FieldLegend id={legendId} variant="label" className="mb-2">
        {legend}
      </FieldLegend>
      {reachNote !== undefined && (
        <FieldDescription id={reachNoteId} className="-mt-2! mb-2">
          {reachNote}
        </FieldDescription>
      )}
      {children}
    </FieldSet>
  )
}

interface ChoiceProps<T extends number | string> extends Omit<
  ChoiceOptionsProps<T>,
  'legendId' | 'inline'
> {
  legend: string
  reachNote?: string
  /** Says why the choice is disabled, or what it does. */
  note?: string
}

export function Choice<T extends number | string>({
  legend,
  reachNote,
  note,
  ...choice
}: ChoiceProps<T>) {
  const legendId = useId()
  const noteId = useId()

  return (
    <Group legend={legend} legendId={legendId} reachNote={reachNote}>
      <ChoiceOptions
        legendId={legendId}
        describedBy={note === undefined ? undefined : noteId}
        {...choice}
      />
      {note !== undefined && (
        <FieldDescription id={noteId}>{note}</FieldDescription>
      )}
    </Group>
  )
}

interface ChoiceOptionsProps<T extends number | string> {
  legendId: string
  value: T
  options: readonly {value: T; label: string; description?: string}[]
  onChange: (value: T) => void
  inline?: boolean
  disabled?: boolean
  describedBy?: string
}

export function ChoiceOptions<T extends number | string>({
  legendId,
  value,
  options,
  onChange,
  inline = false,
  disabled = false,
  describedBy,
}: ChoiceOptionsProps<T>) {
  const optionId = useId()

  return (
    <RadioGroup
      aria-labelledby={legendId}
      aria-describedby={describedBy}
      className={cn('gap-2', inline && 'flex w-auto flex-wrap gap-x-5')}
      value={value}
      disabled={disabled}
      onValueChange={onChange}
    >
      {options.map(option => {
        const id = `${optionId}-${option.value}`
        const descriptionId = `${id}-description`

        return (
          <Field
            key={option.value}
            orientation="horizontal"
            data-disabled={disabled}
            className={cn(inline && 'w-auto gap-2')}
          >
            <RadioGroupItem
              id={id}
              value={option.value}
              aria-describedby={
                option.description === undefined ? undefined : descriptionId
              }
            />
            {option.description === undefined ? (
              <FieldLabel htmlFor={id} className="font-normal">
                {option.label}
              </FieldLabel>
            ) : (
              <FieldContent className="gap-0.5">
                <FieldLabel htmlFor={id}>{option.label}</FieldLabel>
                <FieldDescription id={descriptionId}>
                  {option.description}
                </FieldDescription>
              </FieldContent>
            )}
          </Field>
        )
      })}
    </RadioGroup>
  )
}

interface ToggleProps {
  label: string
  description: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}

export function Toggle({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: ToggleProps) {
  const id = useId()

  return (
    <Field orientation="horizontal" className="gap-3">
      <Switch
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      <FieldContent className="gap-0.5">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription>{description}</FieldDescription>
      </FieldContent>
    </Field>
  )
}
