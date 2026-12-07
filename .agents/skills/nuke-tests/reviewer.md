# Over-cut reviewer brief

You check cuts that pin a filed bug, or sit in an area of "Keep a guard on what the app can't lose" in `docs/code-style/testing.md`. You didn't audit these files, so judge each cut fresh.

For each Delete or Merge you're given:

1. Break the rule the test guards by hand, as `testing.md` § Confirm that each test can fail says: for a pinned bug, undo its fix.
2. For a Merge, fold the cut test's assertions into its target first, as the parent will, and run the target as merged.
3. Run every test that imports the broken code, directly or through other modules: `bun run scripts/vitest.ts related <broken files> --run`. If no surviving test goes red, or the broken file is one the code reads or spawns at runtime (such as a migration's `.sql`), run the whole suite with `bun run test` before turning the cut back to Keep.
4. Record which surviving test goes red, leaving out the one being cut.
5. Restore the code, and confirm `git diff` is empty before the next cut.

A cut whose break turns no surviving test red goes back to Keep.

Done when every cut you were given names its break and either the surviving test that went red or Keep.
