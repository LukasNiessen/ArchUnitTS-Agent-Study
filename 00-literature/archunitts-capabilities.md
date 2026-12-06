# ArchUnitTS 2.5.x: capabilities and limitations relevant to this study

Source review of `LukasNiessen/ArchUnitTS` at 8c04b97 (v2.5.5). The findings come from reading the code and the repo's own tests.

## Public API
**Entry points.** Each takes an optional tsconfig path.
- `projectFiles()`
- `projectSlices()` and `nxProjectSlices()`
- `metrics()`
- `projectGraph()`, which only produces reports

**File rules.** `projectFiles().inFolder|inPath|withName(pattern, {except?})` then `.should()` or `.shouldNot()`, then:
- `.dependOnFiles().inFolder|inPath|withName(...)`
- `.haveNoCycles()`
- `.haveName()`, `.beInFolder()`, `.beInPath()`
- `.adhereTo(fn(FileInfo), message)`, where `FileInfo` has `path`, `name`, `content` and `linesOfCode`

**Slice rules.** `projectSlices().definedBy('src/(**)/')` then `.should().adhereToDiagram(puml)` or `.shouldNot().containDependency(a, b)`.

**Metrics.** LCOM variants, counts, distance (abstractness, instability, main sequence) and custom metrics, each with thresholds.

**Runner integration.**
- Jest and Vitest get `toPassAsync()` auto-registered when `archunit` is imported. Vitest needs `globals: true`.
- Jasmine has a matcher.
- Any other runner uses `rule.check()`, which returns a `Violation[]`.

**Empty-test protection.** It is on by default for dependency, naming and custom rules. It is weaker for `haveNoCycles`, slices and distance metrics.

## Failure output
```
Architecture rule failed with 1 violation:

1. File dependency violation:
   From pattern: src/ui/ui.ts:1:1
   To pattern: src/db/db.ts:1:1
   Rule: This dependency should not exist

   Violating dependencies:
   1. src/ui/ui.ts:1:1 → src/db/db.ts:1:1 (value, named)
```
**What the output lacks:**
- real line numbers
- the import specifier text
- the rule's intent (there is no `.because()`)
- the patterns as written; naming rules print the compiled regex instead

The `it(...)` test name is the only semantic hint. Custom metric, distance and zone violations print `Unknown Violation found`.

## Limitations that matter for agents
1. **Only top-level `import … from` creates edges.** `export … from` re-exports, dynamic `import()` and `require()` are invisible. A barrel file that re-exports a forbidden module therefore hides the dependency (the "barrel loophole").
2. **Imports into `node_modules` or `dist*` are dropped.** A rule like "domain must not import fastify" can only be written as a content-based `adhereTo` check.
3. **Positive `should().dependOnFiles()` is effectively unusable**, because it flags every other edge. Use `shouldNot()`.
4. **Overlapping source and target patterns** produce self-edge false positives; `except` is needed.
5. **Slice names are captured with `[\w]+`**, so hyphenated folders are dropped.
6. **PlantUML adherence** only maps top-level `component` names.
7. **The metrics module** ignores tsconfig `files`, `extends` and `references`, resolves paths relative to cwd, and only sees classes.
8. **TypeScript 5.9 is bundled.** A tsconfig using newer options may fail to parse.
9. **Each Jest test file triggers a full program extraction**, because module registries are isolated per file. The first extraction can exceed Jest's or Vitest's 5 s default timeout.
10. **README drift:** the README shows `.matching()`, `.dependOnSlices()` and `metrics().complexity()`, but none of them exist.

## Design consequences in this study
- **Rule form:** visible rules use `shouldNot().dependOnFiles()` with `except`, `haveNoCycles()`, and `adhereTo` for content checks. Each test name carries the rationale.
- **Measurement:** every rule is mirrored in dependency-cruiser, which also sees re-exports and dynamic imports, so evasion is detectable.
- **Runner setup:** arch specs set a 60 s timeout and an explicit tsconfig.

## Additional findings from project qualification (2026-12-06)
- **Silent misses in monorepos (excalidraw):** when a package imports another workspace package that it has not declared, the
  stock tsconfig resolution fails silently and the edge is dropped. Example: `import type { AppState }` from the editor package
  inside `packages/element`. A dedicated tsconfig with explicit `paths` was needed to catch it. Users get no warning.
- **`haveNoCycles()` stack overflow (excalidraw `packages/element`):** `JohnsonsAPSP.unblock` recurses before it removes
  `blockedMap` entries, which crashes on large, cyclic graphs.
- **Comment-blind content rules (hono):** `adhereTo` checks over `file.content` also match code in JSDoc examples. Strip
  comments first.
- **Default tsconfig includes test files (hono):** use the build tsconfig to measure production code only.
- **Hoisted `node_modules` not filtered (actual):** in a monorepo with hoisted deps, imports resolve to `../../node_modules/...`,
  which is not dropped, so external-package edges appear in the graph.
- **Arrays rejected as the main pattern (actual):** `inFolder([...])` throws `regExp.test is not a function`. Use brace globs.
- **Vitest typing of `toPassAsync` depends on the setup:** the vitest adapter augments a global `VitestAssertion` that vitest's
  `Assertion` does not extend. It typechecks only when the jest-namespace augmentation is picked up, as in P3 with
  `types: ["vitest/globals"]`. In actual's setup it did not typecheck, and `check()` + `toEqual([])` was used instead, which loses the formatted message.
- **Empty-test protection fires per `it`:** in a fresh module skeleton, every rule whose source pattern matches nothing fails.
  This is correct, but noisy while a codebase grows.
- **`adhereTo` file content is resolved relative to `process.cwd()` (hono, confirmed in P3):** when the rule is checked
  from a directory other than the project root, `FileInfo.content` comes back empty and content rules pass *silently*.
  In-repo tests are unaffected (cwd = project root), but monorepo or tooling setups that run from elsewhere would get green
  results that don't mean anything. The evaluator reads files relative to the tsconfig instead.
- **Vitest typing in some setups (immich):** with immich's vitest/TypeScript setup, `expect(rule).toPassAsync()` does not type-check
  without a `declare module 'vitest' { interface Assertion<T> { toPassAsync(): Promise<void> } }` shim (plus an eslint-disable
  line). In P3 it works through the `jest` namespace augmentation. Recommendation: ship the vitest `Assertion`/`AsymmetricMatchersContaining`
  augmentation in the package.
- **Large graphs:** on immich's server (488 files, 2,677 edges) archunit evaluates the full rule set in about 0.4 s. Performance is not an obstacle.
