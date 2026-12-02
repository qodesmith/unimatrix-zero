# Snapshots write a commit object and read the index file without `git`

A Snapshot ran six `git` processes one after another. On Windows each one costs about 45 to 90 ms, nearly all of it start-up, so a User edit Snapshot took about 440 ms. Two of those processes did work too small to need `git`: `commit-tree` writes a few lines of text, compressed and named by its hash, and `ls-files --others` found nested repositories that `git add` can report on its own. So the app writes the commit object itself and reads the index file itself. Both are git's documented on-disk formats. `git` still does the staging, the tree and the ref. Findings: [#351](https://github.com/qodesmith/unimatrix-zero/issues/351).

## Considered Options

- **Keep `commit-tree` and `ls-files --others`.** Rejected: each is a whole process start on Windows, for work Node does in well under a millisecond.

## Consequences

- **The commit object must be byte-for-byte what `git commit-tree -m` writes**, or the Snapshot's ID differs from git's. A test compares the two IDs at several time zones, in both SHA-1 and SHA-256 stores. `git update-ref` checks the object is there before naming it.
- **After `git add`, the app reads the index to see whether a nested repository with a commit went in as a single gitlink entry.** If one did, the app takes it out and stages the old way, so the repository's files are saved and not just a pointer to its commit. A nested repository with no commit makes `git add` fail, which also sends staging the old way.
- **An index the app can't read sends staging back to asking `git`**: an unknown version, a bad header, or a gitlink whose name isn't valid UTF-8. Before falling back, the app deletes that index so no gitlink is left in it.
- **A `git` bump can change the index format.** Versions 2 to 4 are read; anything newer falls back, slower but still right.
