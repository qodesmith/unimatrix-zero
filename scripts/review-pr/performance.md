# Lens: performance

Find work that a user will feel, or that grows until they do.

Know where the time goes in this app:

- **Main is the hub.** SQLite calls are synchronous there, so a slow query or a large synchronous file read stalls every window and every Provider at once.
- **Replies stream.** Code on that path runs many times a second, for each Reply that is running. A small cost there is a large one.
- **Trees get big.** Think of a Tree with a thousand Turns, a canvas showing hundreds of cards, a linked folder with a hundred thousand files, and an attachment of hundreds of megabytes.
- **It stays open for days.** What is added and never removed adds up.

For each change, ask how often it runs and what makes its input grow. Then read the callers to find out, because the diff rarely shows it. Check for:

- synchronous or long work in main, and work repeated for each item that could be done once;
- a query in a loop, a query with no index behind it in `head/app/main/src/modules/database/`, or whole rows read for one column;
- a message sent for each small change, or one that carries a whole Tree when a part would do;
- a component that listens to more than it shows, so each streamed piece redraws the canvas, and a value rebuilt each render that defeats a memo further down;
- a file or a list read whole into memory with no limit;
- a large library loaded at start for something few people open;
- a listener, a timer, a cache or a map that only ever grows.

Every finding names the trigger, how often it happens, and the size it reaches in real use. If you can't name all three, it isn't a finding. Shaving a cost nobody would notice isn't one either.

It is `must-fix` when a person would see it: the window freezes, streaming stutters, memory climbs until something fails. Otherwise it is `worth-fixing`.

Categories:

- `blocked-process`: main, a Provider host or the window can't respond meanwhile.
- `chatty-ipc`: too many messages, or messages that are too large.
- `excess-render`: components redraw when nothing they show has changed.
- `unbounded-work`: time or memory grows with input and has no limit.
- `slow-query`: a query that repeats, scans or reads more than it needs.
- `heavy-load`: something loads earlier or more often than it is used.
- `resource-leak`: something is kept after its use has ended.
