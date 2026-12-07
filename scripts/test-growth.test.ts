import {describe, expect, it} from 'vitest'

import {netGrowth, testGrowth} from './test-growth.ts'

const DIFF = `diff --git a/app/main/src/modules/a/main.test.ts b/app/main/src/modules/a/main.test.ts
index 1111111..2222222 100644
--- a/app/main/src/modules/a/main.test.ts
+++ b/app/main/src/modules/a/main.test.ts
@@ -4 +4,3 @@
-it('old name', () => {
+it('new name', () => {
+  it.each([1, 2])('a row %i', () => {})
+test.skip('later', () => {})
diff --git a/app/renderer/src/modules/b/ui/B.test.tsx b/app/renderer/src/modules/b/ui/B.test.tsx
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/app/renderer/src/modules/b/ui/B.test.tsx
@@ -0,0 +1,2 @@
+it('renders', async () => {})
+  const name = 'it(' + "'x'"
diff --git a/app/renderer/src/modules/d/ui/D.test.tsx b/app/renderer/src/modules/d/ui/D.test.tsx
index 7777777..8888888 100644
--- a/app/renderer/src/modules/d/ui/D.test.tsx
+++ b/app/renderer/src/modules/d/ui/D.test.tsx
@@ -9,0 +10 @@
+it('focuses the Input', async () => {})
diff --git a/app/extractor/src/modules/c/main.browser.test.ts b/app/extractor/src/modules/c/main.browser.test.ts
deleted file mode 100644
index 4444444..0000000
--- a/app/extractor/src/modules/c/main.browser.test.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-it('reads a PDF', () => {})
-it('reads a docx', () => {})
diff --git a/app/main/src/modules/a/main.ts b/app/main/src/modules/a/main.ts
index 5555555..6666666 100644
--- a/app/main/src/modules/a/main.ts
+++ b/app/main/src/modules/a/main.ts
@@ -1 +1 @@
+it('in a source file', () => {})
`

describe('testGrowth', () => {
  it('counts the tests a diff adds and removes in test files, by where they run', () => {
    const growth = testGrowth(DIFF)

    expect(growth.added).toEqual({node: 3, browser: 2})
    expect(growth.removed).toEqual({node: 1, browser: 2})
    expect(netGrowth(growth)).toBe(2)
  })

  it('names a new Chromium test file, and no file it changes or deletes', () => {
    expect(testGrowth(DIFF).newBrowserFiles).toEqual([
      'app/renderer/src/modules/b/ui/B.test.tsx',
    ])
  })
})
