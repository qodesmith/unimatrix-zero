interface MissingProgramProps {
  name: string
  program: string
}

export function MissingProgram({name, program}: MissingProgramProps) {
  return (
    <p className="text-sm text-destructive">
      {name} needs <span className="font-mono text-xs">{program}</span>, a
      program this computer doesn’t have.
    </p>
  )
}
