import {Field, FieldDescription, FieldLabel} from '#shadcn/ui/field'
import {Input} from '#shadcn/ui/input'
import {useId} from 'react'

/** The caller keeps the password, and only until it is sent. */
export function PasswordField({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const id = useId()

  return (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={id}>Your computer’s password</FieldLabel>
      <Input
        id={id}
        type="password"
        autoComplete="off"
        value={value}
        disabled={disabled}
        onChange={event => {
          onChange(event.target.value)
        }}
      />
      <FieldDescription className="text-xs">
        The one you use to sign in to this computer. It’s used for this one
        command and never saved.
      </FieldDescription>
    </Field>
  )
}
