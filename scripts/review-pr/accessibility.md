# Lens: accessibility

Use each changed screen in your head three times: with only a keyboard, with a screen reader, and with low vision or motion turned down. Find where one of those people gets stuck or is left out.

The controls are shadcn components on Base UI, which already handle roles, focus and keys when used as intended. Open the component in `head/app/renderer/src/shadcn/ui/` before you say something is missing, and look for where this PR overrides, wraps or replaces what it gives.

**Keyboard**

- Everything a pointer can do, keys can do too: hover actions, drag, canvas pan and zoom, a click on a card.
- When what has focus goes away (a dialog closes, a row is deleted, a button is swapped or disabled), focus lands somewhere sensible. Follow the state change to what is drawn next.
- Focus stays visible, and moves in the order the screen reads.
- A shortcut doesn't fire while someone is typing.

**Screen reader**

- Each control has a name that says what it does. An icon needs one, and a repeated "Delete" needs to say what it deletes.
- The element matches the job: a button acts, a link goes somewhere, a heading titles a section.
- Something that changes without being pressed is announced: a Reply that finishes, an error, a card that asks for permission. Text that streams must not be read out piece by piece.
- A state such as open, selected or busy is exposed, and matches what is on screen.

**Sight and motion**

- A state is told by more than its color.
- Text and controls stand out from their background in both the light and the dark set. Take both values from `head/app/renderer/src/modules/theme/hearth.ts` and name them. Without both values, leave it out.
- Movement stops when the system asks for less motion.
- Text can grow without being cut off.

It is `must-fix` when someone can't finish the task or can't know its outcome. Otherwise it is `worth-fixing`.

Categories:

- `lost-focus`: focus disappears or lands somewhere wrong.
- `no-keyboard-path`: it needs a pointer.
- `wrong-semantics`: the role, element or exposed state is wrong.
- `missing-name`: a control or an image has no useful name.
- `silent-change`: something important changes unannounced.
- `color-alone`: color is the only sign.
- `low-contrast`: two named colors are too close.
- `ignored-motion-setting`: it moves despite the system setting.
