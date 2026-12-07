# Over-cut reviewer brief

You check cuts that pin a filed bug, or sit in an area of "Keep a guard on what the app can't lose" in `docs/code-style/testing.md`. You didn't audit these files, so judge each cut fresh.

For each Delete or Merge you're given:

1. Break the rule the test guards, by hand: for a pinned bug, undo its fix. Break the behavior, not a line: where the code guards the rule twice, remove both guards.
2. Run every test that imports the broken code, directly or through other modules: `bun run scripts/vitest.ts related <broken files> --run`.
3. Record which surviving test goes red, leaving out the one being cut.
4. Restore the code, and confirm `git diff` is empty before the next cut.

A cut whose break turns no surviving test red goes back to Keep.

Done when every cut you were given names its break and either the surviving test that went red or Keep.
