# Lens: interface

Judge the renderer as React code and as something a person who isn't a developer uses.

Read these in `base/`: `docs/code-style/modules-and-state.md`, `docs/code-style/styling-and-color.md`, and **The non-developer's path** in `docs/prd/01-initial-release/01-product.md`. The stack is React, TanStack Query and Store, Tailwind, and shadcn on Base UI. There is no server rendering and no router, so advice about those doesn't apply.

**State.** For every piece of state the PR adds, name its owner: the query cache for what main holds, a machine for something with phases, a store for what several places share, `useState` for one simple toggle. Trouble starts when the same fact lives twice, or when separate flags can disagree. Ask what happens to it when the user opens another Tree, closes the panel, or main sends an event meanwhile.

**Effects.** For each effect, ask what outside React it keeps in step. If the answer is nothing, the work belongs in the render or in the event handler. If there is one, check its cleanup and what a fast repeat does.

**Components.** Read each new component's props as its caller. Look for a prop that switches between two different components, props handed down through layers that ignore them, and parts the caller must assemble in the right order.

**Parts.** Look in `base/app/renderer/src/shadcn/ui/` before accepting a hand-built control. Look for styling that fights a component instead of using its variants.

**The person using it.** Walk each new path as a user: first time with nothing there, waiting, slow, failed, offline, very long text, very many items. Each wait needs a sign that something is happening, close to what they pressed. Each failure needs plain words and something to do next. Words such as "session", "process" or an error code mean nothing to them.

Lint already checks hook rules, state set in effects, raw colors and controls built outside shadcn. Leave those to it. Focus, keyboard and screen readers belong to the accessibility lens, and speed to performance.

Categories:

- `misplaced-state`: state with the wrong owner, or flags that should be one machine.
- `copied-state`: the same fact held twice, so the two can disagree.
- `needless-effect`: an effect doing work a render or a handler should do, or one that doesn't clean up.
- `component-shape`: props or composition that make the component hard to use right.
- `stock-part-bypassed`: a hand-built or heavily overridden part where shadcn has one.
- `missing-feedback`: the user can't tell that something is happening, or has happened.
- `dead-end`: a state or message the user can't understand or get past.
