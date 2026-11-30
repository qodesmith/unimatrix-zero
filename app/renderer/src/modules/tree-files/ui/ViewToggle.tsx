import {ToggleGroup, ToggleGroupItem} from '#shadcn/ui/toggle-group'

interface ViewToggleProps<T extends string> {
  label: string
  value: T
  options: {value: T; label: string}[]
  onChange: (next: T) => void
}

export function ViewToggle<T extends string>({
  label,
  value,
  options,
  onChange,
}: ViewToggleProps<T>) {
  return (
    <ToggleGroup
      aria-label={label}
      spacing={0}
      value={[value]}
      onValueChange={([next]) => {
        const picked = options.find(option => option.value === next)

        if (picked) onChange(picked.value)
      }}
      className="self-start rounded-lg bg-muted p-0.5"
    >
      {options.map(option => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground group-data-[spacing=0]/toggle-group:rounded-md aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
