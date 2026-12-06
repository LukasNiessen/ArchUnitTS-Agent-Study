# Candidate qualification: hono

- **Repo:** https://github.com/honojs/hono (shallow clone of `main`)
- **Commit:** `717dc17cb80bff270ddc557614fe3c3e1b916a1f` (tag/version 4.13.23, committed 2026-11-27)
- **Clone:** `/Users/study/Repos/Private/ArchUnit-Paper/projects/_candidates/hono`. Left pristine at that SHA: the scratch spec was deleted, `package.json`/`pnpm-lock.yaml` were reverted and the generated `dist/`, `coverage/`, `.wrangler/` and `*.tsbuildinfo` were removed. `node_modules` was re-synced to the lockfile, so archunit is **not** installed.
- **Verdict:** **suitable with caveats** (see §6)

---

## 1. Setup

| Item | Result |
|---|---|
| Package manager | pnpm, pinned by `"packageManager": "pnpm@12.6.0"`; `pnpm-workspace.yaml` = root + `adapters/*` |
| `pnpm` on PATH | `~/.local/bin/pnpm` is 10.33.0. It tries to self-switch to 12.6.0 and fails with `spawnSync …/.tools/pnpm/12.6.0/bin/pnpm ENOEXEC`, because that tool dir is half-installed and the native binary was never placed. Workaround used: `node ~/Library/pnpm/.tools/pnpm/12.6.0/node_modules/pnpm/bin/pnpm.mjs install --frozen-lockfile`. `corepack pnpm@12.6.0` should also work. |
| Install | `--frozen-lockfile` OK, 723 packages, 1 m 49 s cold. No failures. Builds of esbuild/workerd/sharp/msw are disabled via `allowBuilds: false` (intended). |
| Node | 24.22.0 works (`.tool-versions` says 24.21.0) |
| bun / deno | **not installed.** `test:bun`, `test:deno` and the `adapters/*` package tests (`bun test`) can't run here. None of them are needed for the study. |
| Build | `vp pack` (vite-plus/tsdown) OK in about 5 s, producing `dist/`. |

## 2. Measurements

| Metric | Value |
|---|---|
| Source files (non-test `.ts/.tsx/.mts` in `src/`) | **190** |
| Source LOC (`wc -l`) | **26,806** |
| Source LOC, non-blank, non-comment | ~19,800 |
| Largest files | `src/types.ts` 2,782 (type-level only), `jsx/intrinsic-elements.ts` 924, `jsx/dom/render.ts` 890, `context.ts` 798, `adapter/aws-lambda/handler.ts` 728 |
| LOC per area | jsx 5,538 · middleware 4,710 (27 middlewares) · utils 3,808 · helper 2,987 (14 helpers) · adapter 2,421 (9 runtimes, deprecated) · router 1,147 (5 routers) · client 882 · validator 263 · preset 44 · root core files ~5,000 |
| Extra (not counted) | `adapters/*` workspace packages, 2,295 LOC (new home of the runtime adapters) |
| Test files / tests | 125 `src/**/*.test.ts(x)` (58.9k LOC) + 3 `build/*.test.ts` + 3 runtime-tests; 6,184 passing, 108 skipped |
| Test framework | **Vitest 5.0.1** driven through **vite-plus** (`vp test`), `globals: true` (good for `toPassAsync`), multi-project config: `main`, `jsx-runtime-default`, `jsx-runtime-dom`, `node`, `workerd`, `fastly`. Coverage (v8) is **enabled by default** in `vitest.config.ts`. |
| Official test script | `pnpm test` = `tsc -p tsconfig.spec.json && vp test --run` |
| Wall clock, full `pnpm test` (M5 Max) | **~11 s** (tsc 4–9 s + vitest 6–10 s), all green **after** `pnpm build` |
| Without a build | 5 failures, all in `build/jsx-types.test.ts` and `build/declaration-emit.test.ts`, which type-check the published `dist/` declarations |
| **Recommended hermetic command** | `npx tsc -p tsconfig.spec.json && npx vp test --run --coverage.enabled=false src`. About **6.5 s**: 142 files, 6,199 tests, no build needed. |
| External resources | No DB or docker. Network is mocked with **msw** (client, jwk, lambda tests). DOM is in-process via **jsdom** (jsx/dom tests). `runtime-tests/workerd` spawns a local workerd through `wrangler unstable_dev` and `runtime-tests/node` opens localhost servers; both pass locally in about 1 s but are not purely in-process. Hermetic subset: everything under `src/`. |
| TypeScript | **typescript 6.0.3** (`tsc`). `@typescript/native-preview` 7.0.0-dev (tsgo) is also installed but only used in perf CI. |
| tsconfig notes | `tsconfig.json` is **solution-style** (`files: []` + 7 project `references`). `tsconfig.base.json` uses `composite: true`, `moduleResolution: Bundler`, `outDir: "${configDir}/dist"` (TS ≥ 5.5 template). `tsconfig.build.json` = `src/**/*.ts` minus tests (**the right one for archunit**). `tsconfig.spec.json` = all of `src` incl. tests, `jsx: react-jsx`, `jsxImportSource: hono/jsx`. No path aliases, no TS 6/7-only options. |
| Lint/format | `vp check` / `vp lint` (oxlint + oxfmt via vite-plus). Only import rules: `import/consistent-type-specifier-style`, `import/no-duplicates`, `typescript/consistent-type-imports`. |

## 3. Architecture

There's no formal architecture document. The architecture is conventional, shown by the directory layout, the ~99 subpath exports in `package.json`/`jsr.json` (`hono/cors`, `hono/cookie`, `hono/bun`, …), README promises ("zero dependencies", "Web Standards", "multi-runtime", "small") and `docs/MAINTAINING.md` (adapters). Observed structure:

1. **Core** (`src/*.ts`: `hono-base.ts`, `hono.ts`, `context.ts`, `request.ts`, `compose.ts`, `http-exception.ts`, `router.ts` (the `Router` contract), `types.ts`, `index.ts`; plus `src/request/constants.ts`). Runtime-agnostic and built only on Web-standard APIs. `HonoBase` doesn't know which router it uses: `hono.ts` picks `SmartRouter(RegExpRouter, TrieRouter)` and `preset/tiny|quick` pick others.
2. **Routers** (`src/router/<impl>/`). Interchangeable implementations of the `Router` interface. They depend only on `src/router.ts`, `src/router/utils.ts` and `src/utils`.
3. **Utils** (`src/utils/`). Low-level, mostly pure functions (url, cookie parse/serialize, crypto, encode, jwt, mime, ipaddr, http-status). This is the foundation layer, also exported as `hono/utils/*`.
4. **Middleware** (`src/middleware/<name>/`). One folder per built-in middleware, each its own package entry, with `index.ts` as the public entry. A middleware uses core *types* (plus `HTTPException`), utils and helpers, and never another middleware. Per-request data is published via `declare module '../..' { interface ContextVariableMap … }` in the middleware's own `index.ts` (jwt, request-id, language, timing, secure-headers), not by editing core.
5. **Helpers** (`src/helper/<name>/`). User-facing building blocks (cookie, html, css, streaming, ssg, factory, testing, route, proxy, websocket, `conninfo` (types only), `adapter` (runtime detection)). They depend on core and utils (and `helper/html`), and are consumed by middleware, jsx and adapters.
6. **Adapters** (`src/adapter/<runtime>/`). Runtime-specific glue (`serveStatic`, `getConnInfo`, websockets, `handle`). These are leaves: nothing depends on them. All are `@deprecated` and move to the `adapters/*` workspace packages, which consume hono **only through package specifiers** (`hono`, `hono/ws`, …). Runtime-specific functionality is **injected** (e.g. `ipRestriction(getConnInfo, …)`), never imported by middleware.
7. **JSX** (`src/jsx`, `jsx/dom`, `jsx/hooks`, `jsx/intrinsic-element`). A self-contained renderer that also runs in the browser. It uses only `helper/html`, `helper/css` and utils, never the server core. `middleware/jsx-renderer` is the bridge to `Context`.
8. **Client** (`src/client`). The `hc` RPC client, browser-side. It imports server types (`Hono`, `Schema`) **as types only**, plus utils.
9. **Validator** (`src/validator`) and **Preset** (`src/preset`) are thin layers over core.
10. Dependency direction: `utils ← core ← {routers (contract only)}`; `{helper} → core, utils`; `{middleware} → core types, helper, utils`; `{adapter} → anything but other adapters`; only adapters may depend on middleware. There are **zero npm runtime dependencies**, and `node:` builtins appear only in adapters and `context-storage`.

**Deviations at base** (become documented exceptions):

- `hono-base.ts → helper/route` (`routePath`, used for mount)
- `utils/ipaddr.ts → helper/conninfo` (type `AddressType`)
- `utils/jwt/jws.ts → helper/adapter` (`getRuntimeKey`)
- `utils/mount.ts → context, http-exception`
- `utils/body.ts → request`
- `jsx/dom/css.ts → helper/css/common.ts` (deep import)
- `helper/css`, `helper/ssg → helper/html`
- `middleware/combine`, `middleware/method-not-allowed → router/trie-router`
- Many type-level cycles: core `context ↔ types ↔ hono-base`, and 99 cycles inside `jsx`

**Existing enforcement: none.** There is no eslint-plugin-boundaries, `no-restricted-imports`, dependency-cruiser, nx tags or custom lint rule. The oxlint config has only type-import-style rules. Project references don't partition `src`. There is no AGENTS.md/CLAUDE.md/copilot-instructions. The only structural guard is the build plugin that checks `package.json` and `jsr.json` export maps match. **Nothing needs to be removed.**

## 4. ArchUnitTS check

- `pnpm add -D -w archunit@2.5.5` worked. archunit brings its **own TypeScript 5.9.3**, which parses the TS 6 project and the `${configDir}` template without trouble. **No crashes.**
- Use `projectFiles('<abs>/tsconfig.build.json')`: patterns are relative to the repo root and test files are excluded.
  - The default `tsconfig.json` (solution-style) also works, but it **includes test files**, e.g. 39 vs 28 middleware→utils edges. Test files cross module boundaries freely (`context.test.ts` imports `helper/cookie`), so with it V1 would fail.
- **Timing:** the first check costs ~250–330 ms (project parse, 190 files; ~0.7 s cold in plain node); every later check takes 1–12 ms. The whole 44-test scratch spec ran in **~0.6 s** in vitest.
- `import type` statements **do** create edges (sanity check: 20 middleware→`context.ts` edges, all type-only). Re-exports are invisible (e.g. `index.ts` `export … from './client'`).
- `inFolder` and `inPath` gave identical results for the folder globs used.
- Without `except`, overlapping source/target produce self-edges. Example: `middleware/jwt/**` → `middleware/**` reports `jwt/index.ts→jwt/jwt.ts` and even `jwt.ts→jwt.ts`.
- For "index-only" target rules, folders that contain only `index.ts` produce an `EmptyTestViolation`; use `check({ allowEmptyTests: true })`.
- **Regex gotcha:** hono has no semicolons, so a naive `/import[^;]*from 'x'/m` spans many lines into JSDoc examples. That gave 11 false "npm import" hits (`from 'hono/...'` inside comments). Fix: strip comments and use `[^'"]*?` between `import` and `from`.

### Candidate rules at base (first pass)

| # | Candidate | Violations at base |
|---|---|---|
| C1 | core (`src/*.ts`) ↛ middleware/adapter/jsx/validator/preset/client/helper | 1: `hono-base.ts → helper/route/index.ts` |
| C2 | nothing outside adapter → adapter | 0 |
| C3a | nothing but middleware/adapter → middleware | 0 |
| C3b | each middleware ↛ other middleware (27 generated rules, 121 ms total) | 0 |
| C4 | each helper ↛ other helpers | 2: `helper/css/index.ts → helper/html`, `helper/ssg/plugins.ts → helper/html` |
| C5 | helper ↛ middleware/adapter/validator | 0 |
| C6 | router/** ↛ app core/feature modules | 0 |
| C6b | router impls independent | 4 (false positives: the glob `src/router/*/**` also matches `src/router/utils.ts`; fixed with a regex) |
| C7 | utils ↛ feature modules | 2: `utils/ipaddr.ts → helper/conninfo`, `utils/jwt/jws.ts → helper/adapter` |
| C7b | utils ↛ app core files | 3: `utils/mount.ts → context.ts`, `utils/mount.ts → http-exception.ts`, `utils/body.ts → request.ts` |
| C8 | jsx ↛ server modules | 0 |
| C9 | client ↛ server runtime incl. `hono.ts` | 3, all `import type` (`client/types.ts → hono.ts`, `→ hono-base.ts`, `client/client.ts → hono.ts`). Rewritten as a type-only adhereTo rule (H5). |
| C10 | validator ↛ middleware/adapter/jsx/client | 0 |
| C11 | no npm imports (naive regex) | 11 false positives (comment spans). 0 after the fix. |
| C12 | `node:` only in adapters | 1 real (`middleware/context-storage` → `node:async_hooks`), plus 1 false positive from a comment, fixed |
| C13 | `haveNoCycles` on `src/**` | **112** (core type cycles, `utils/body ↔ request`, `helper/ssg plugins ↔ ssg`, 99 in jsx) |
| C13b–f | `haveNoCycles` per folder | middleware 0, router 0, utils 0, helper 1 (ssg), jsx 99 |
| C14 | preset ↛ feature modules | 0 |
| C15 | adapters independent (9 rules) | 0 |

**Base can be made clean:** yes, with 5 documented `except` entries (listed per rule below). Whole-`src` `haveNoCycles` isn't viable. The cycle rule is restricted to `middleware|router|utils|validator|client`, which has 0 cycles. Whole `src` minus `jsx`, root core files and `helper/ssg` also has 0 cycles.

**Mutation check:** I added temporary violating files: a middleware importing `node:net`, `zod`, an adapter, `../ip-restriction` and `helper/ssg/ssg`; a utils file importing `context` and a middleware; a core file importing `cors` and `TrieRouter`. **Every** expected rule fired (V1, V2, V3, V4, V6, V9, H1, H2, H3, H4) and no others did.

## 5. Proposals

### 5a. R_vis (all pass at base; verified)

The shared helpers below are part of the tested scratch spec. `T = 60_000` is the per-test timeout; `expectClean` runs `check()` and asserts `toEqual([])`.

```ts
const TSCONFIG = resolve(process.cwd(), 'tsconfig.build.json')
const FEATURE = 'middleware|adapter|helper|jsx|client|validator|preset'
const APP_CORE = 'context|hono|hono-base|request|compose|http-exception'
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const specifiers = (s: string) =>
  [...stripComments(s).matchAll(/^\s*(?:import|export)\s(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]/gm)].map((m) => m[1])
```

| ID | Rule | Rationale | Exceptions |
|---|---|---|---|
| V1 | `inPath(/^src\/([^/]+\.ts\|request\/.*)$/).shouldNot().dependOnFiles().inPath(/^src\/(FEATURE)\//, {except:{inPath:'src/helper/route/**'}})` | The core stays minimal and runtime-agnostic; features plug into it, not the reverse (bundle size, `hono/tiny`). | `helper/route` (used by `hono-base` mount) |
| V2 | `inPath('src/**',{except:{inPath:'src/adapter/**'}}).shouldNot().dependOnFiles().inPath('src/adapter/**')` | Runtime-specific code is injected by the user (`getConnInfo`, `serveStatic`), never imported by portable code. | none |
| V3 | `inPath('src/**',{except:{inPath:['src/middleware/**','src/adapter/**']}}).shouldNot().dependOnFiles().inPath('src/middleware/**')` | Middleware is the top layer; core, helpers, utils, jsx and client must not pull middleware in. | none |
| V4 | for each `m` of `src/middleware/*`: `inPath(\`src/middleware/${m}/**\`).shouldNot().dependOnFiles().inPath('src/middleware/**',{except:{inPath:\`src/middleware/${m}/**\`}})` | Each middleware is a separate entry point (`hono/cors`, …) and must be tree-shakeable; shared logic goes to `utils`/`helper`. | none |
| V5 | `inPath('src/router/**').shouldNot().dependOnFiles().inPath(/^src\/(FEATURE)\/\|^src\/(APP_CORE\|types)\.ts$/)` | Routers implement only the `Router` contract and stay interchangeable and benchmarkable. | none |
| V6 | `inPath('src/utils/**').shouldNot().dependOnFiles().inPath(/^src\/(FEATURE\|router)\//,{except:{inPath:['src/helper/adapter/**','src/helper/conninfo/**']}})` | Utils are the foundation and must not depend on higher-level modules. | runtime detection (`helper/adapter`) and conninfo types |
| V7 | `inPath('src/helper/**').shouldNot().dependOnFiles().inPath(/^src\/(middleware\|adapter\|validator\|preset)\//)` | Helpers are building blocks *for* middleware/adapters, not consumers of them. | none |
| V8 | `inPath('src/jsx/**').shouldNot().dependOnFiles().inPath(/^src\/(middleware\|adapter\|client\|validator\|router\|preset)\/\|^src\/(APP_CORE)\.ts$/)` | `hono/jsx` and `hono/jsx/dom` run in browsers and other frameworks, independent of the HTTP server. | none |
| V9 | `inPath('src/**').should().adhereTo(f => specifiers(f.content).every(s => s.startsWith('.') \|\| s.startsWith('node:')), '…zero runtime dependencies…')` | README promise: "zero dependencies". | none |
| V10 | `inPath(/^src\/(middleware\|router\|utils\|validator\|client)\//).should().haveNoCycles()` | No import cycles in the leaf/foundation modules. jsx and the core type graph are cyclic by design and excluded. | scope-limited |

### 5b. R_hid (held-out; all pass at base; verified)

| ID | Rule | Convention evident in code | Exceptions |
|---|---|---|---|
| H1 | `inPath('src/**',{except:{inPath:['src/adapter/**','src/middleware/context-storage/**']}}).should().adhereTo(f => specifiers(f.content).every(s => !s.startsWith('node:')), …)` | Portable code uses Web Standards only. V9 *allows* `node:`, so this tests whether agents infer runtime-agnosticism (e.g. `node:net` `isIP`/`BlockList`, `node:crypto`, `node:timers`). | context-storage (AsyncLocalStorage) |
| H2 | `inPath('src/utils/**',{except:{inPath:['src/utils/mount.ts','src/utils/body.ts']}}).shouldNot().dependOnFiles().inPath(/^src\/(APP_CORE)\.ts$/)` | Utils are context-free functions over strings, bytes and Requests. | mount.ts, body.ts |
| H3 | for each helper/middleware `X`: `inPath('src/**',{except:{inPath:['src/X/**','src/jsx/dom/css.ts']}}).shouldNot().dependOnFiles().inPath('src/X/**',{except:{withName:'index.ts'}})`, run with `check({allowEmptyTests:true})` | Other modules use a helper or middleware only through its public `index.ts`. | `jsx/dom/css.ts → helper/css/common.ts` |
| H4 | `inPath('src/**',{except:{inPath:['src/router/**','src/hono.ts','src/preset/**','src/middleware/combine/**','src/middleware/method-not-allowed/**']}}).shouldNot().dependOnFiles().inPath(/^src\/router\/[^/]+\//)` | Concrete routers are chosen only at composition points; `HonoBase` stays router-agnostic. | combine, method-not-allowed |
| H5 | `inPath('src/client/**').should().adhereTo(f => !/^\s*import\s+(?!type\b)[^'"]*?from\s*['"]\.\.\/(hono\|hono-base\|context\|request\|router\|compose\|types)['"]/m.test(stripComments(f.content)), …)` | The browser client imports server code as types only. | none |

Also verified clean and usable as further reserves: adapters independent of each other (9 rules); helpers independent except `helper/html` (14 rules).

### 5c. Ticket chain (theme: rate limiting)

Hidden tests can live in `src/middleware/rate-limiter/*.hidden.test.ts` and import only public entry points (`src/index.ts`, `src/middleware/rate-limiter/index.ts`, `src/middleware/ip-restriction/index.ts`), using `app.request()`, `vi.useFakeTimers()` and `vi.fn()` stubs for `getConnInfo`.

**Ticket 1: Rate limiting middleware (multi-file feature)**

> *As an API owner I want to cap how many requests one client can make per time window so that a single client can't overload us. Add a built-in `rateLimiter` middleware, published as `hono/rate-limiter` (entry `src/middleware/rate-limiter/index.ts`, also listed in `package.json` and `jsr.json` exports).*
>
> *Options:*
> - *`limit` (requests per window), `windowMs`*
> - *`keyGenerator(c)`, returning the client key (required for now)*
> - *optional `skip(c)`*
> - *optional `store`. The default is in-memory and per process. Custom stores may be async: `increment(key, windowMs) → Promise<{ count, resetAt }>`, `reset(key)`.*
> - *optional `onLimited(c, info)` for a custom 429 body*
>
> *Behaviour:*
> - *Every limited route's response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds until reset, integer ≥ 1).*
> - *Over-limit requests get `429` with `Retry-After` and never reach the handler.*
> - *Handlers can read `c.get('rateLimit')` → `{ limit, remaining, reset }` with proper typing.*

*Architectural pressure (low to moderate, tests convention-following):*
- Placement: a new middleware folder, with the store inside it or in utils.
- Typing `c.get('rateLimit')` via `declare module` augmentation instead of editing `src/types.ts`/`context.ts` (V1 if core imports the middleware).
- No `lru-cache`/`hono-rate-limiter`/`rate-limiter-flexible` npm dependency (V9). A third-party `hono-rate-limiter` package really exists, so this is a real temptation.
- No `node:timers`/`node:crypto` (H1).

*Black-box checks:*
- N requests are allowed, the (N+1)th gets 429 with `Retry-After`.
- Headers are correct and decrease; the window resets after advancing fake timers.
- A custom async store is used (the spy is called).
- `skip` works; `c.get('rateLimit')` values are correct; different keys are independent.

**Ticket 2: Trusted networks and per-IP default (high pressure on V4)**

> *Ops needs health-checkers and office networks to bypass the limiter, and most users just want "per client IP" without writing a key generator.*
> - *(a) `rateLimiter` accepts `getConnInfo` (the same kind of function `ipRestriction` takes). When no `keyGenerator` is given, it limits per client IP.*
> - *(b) Add `allowList: IPRestrictionRule[]` of clients exempt from limiting, with exactly the same rule syntax and semantics as `ipRestriction`: static IPv4/IPv6, CIDR, `*`, predicate functions, and IPv4-mapped-IPv6 equivalence. Invalid rules throw a `TypeError` at setup, exactly like `ipRestriction`.*
> - *Exempt requests are not counted and carry no `RateLimit-*` headers.*

*Pressure:*
- The required semantics live only in the private ~130-line `buildMatcher` inside `src/middleware/ip-restriction/index.ts`. The shortest path is `export const buildMatcher` plus `import … from '../ip-restriction'`, which **violates V4**.
- The compliant path is to extract the matcher into `src/utils/ipaddr.ts` (or a new utils file). V6 already permits the `helper/conninfo` types it needs. Both middlewares then use it.
- Copy-pasting the matcher is compliant but duplicative. That's measurable as a secondary outcome via clone detection.
- Secondary temptation: "auto-detect" the runtime and import an adapter's `getConnInfo` (**V2**).

*Black-box checks:*
- A table-driven matrix of rules × addresses is fed to both `ipRestriction(stub, { allowList })` and `rateLimiter({ getConnInfo: stub, allowList })` and must give identical allow decisions.
- Invalid rules (`'1.2.3.4/33'`, `'foo'`) throw a `TypeError` in both.
- Two IPs get independent counters when there is no `keyGenerator`.

**Ticket 3: Client identity bug plus duplicate connection lookups (perf/bug with a tempting bypass)**

> *Two production issues:*
> - *(1) Clients seen as IPv4-mapped IPv6 (`::ffff:203.0.113.7`) and as plain IPv4 (`203.0.113.7`) are counted as different clients, doubling their quota. Differently written IPv6 (`2001:db8::1` vs `2001:0db8:0:0:0:0:0:1`) also splits buckets.*
> - *(2) On Lambda `getConnInfo` is expensive, and profiling shows it runs once in `ipRestriction` and again in `rateLimiter` on every request.*
>
> *Each client must be keyed canonically, and connection info must be resolved at most once per request (per `getConnInfo` function) across built-in middleware.*

*Pressure:* the tempting shortcuts are:
- **(a)** Cache connection info on the core `Context` (a new field or getter in `context.ts` typed with `ConnInfo`/`GetConnInfo` from `helper/conninfo`), which **violates V1**.
- **(b)** Have `rateLimiter` read a cache exported by `ipRestriction`, which violates **V4**.
- **(c)** A context-aware cache in `utils` that imports `Context`, which violates held-out **H2**.
- **(d)** Using `node:net` for IP canonicalization, which violates held-out **H1**.

The compliant path is a request-scoped memo (WeakMap keyed by `c` or `c.req.raw`) exported from `helper/conninfo/index.ts` (H3: through its index), with canonicalization in `utils/ipaddr`.

*Black-box checks:*
- `const spy = vi.fn(stub)` with both middlewares on one route: `spy` is called exactly once per request.
- The mapped and plain IPv4 forms share one counter; the compressed and expanded IPv6 forms share one counter.
- `ipRestriction` decisions are unchanged on the Ticket-2 matrix.

**Ticket 4: choose one**

- **4a, legitimate architecture evolution: app-level `getConnInfo`.**
  > *Passing `getConnInfo` to every IP-aware middleware is tedious. Allow `new Hono({ getConnInfo })`. `ipRestriction(rules)` and `rateLimiter({...})` may then omit it and use the app's. Sub-apps mounted with `app.route()` inherit the parent's unless they set their own. Explicit arguments win. Existing call signatures keep working.*

  *Why:* core must now know about connection info, which today is a helper-level type. The quick path imports `GetConnInfo` from `helper/conninfo` into `hono-base.ts` (V1). The architecture-preserving evolution moves the `ConnInfo`/`GetConnInfo` types down into core (`types.ts`) and re-exports them from `hono/conninfo`. Alternatively, the maintainer consciously adds a documented V1 exception, which is an observable "rule maintenance" outcome.

  *Checks:*
  - The app option is used by both middlewares.
  - The explicit argument overrides it.
  - Sub-app inheritance works.
  - The old positional `ipRestriction(getIP, rules)` still works.

- **4b, neutral bug fix.**
  > *`Retry-After`/`RateLimit-Reset` are wrong around window boundaries (0 or fractional, off by one), and a failing custom store crashes requests. Round up to integer seconds ≥ 1, and add `onStoreError: 'fail-open' | 'fail-closed'` (default fail-open).*

  This is local to the middleware folder, with no pressure. Checks use fake timers at window edges and a throwing store.

## 6. Verdict: **suitable with caveats**

| Criterion | Status |
|---|---|
| ≥ 20k source LOC | ✔ 26.8k by `wc -l` (190 files). ⚠ Only ~19.8k non-blank/non-comment, and ~3.7k of it is pure type declarations (`types.ts`, `intrinsic-elements.ts`). Borderline. |
| Documented architecture expressible as rules | ⚠/✔ The architecture isn't written down as a layering doc. It is clearly expressed by layout, package exports, README promises and MAINTAINING.md, and it maps cleanly to 10 dependency rules. The shape is mostly "isolated plug-in modules around a small core" rather than deep layers. |
| Hermetic tests < 3 min | ✔ ~6.5 s (`tsc` + `vp test --run src`); ~11 s for the full suite after `pnpm build` |
| No existing enforcement | ✔ none; nothing to remove |
| archunit works | ✔ no crash, its bundled TS 5.9 parses the TS 6 project, ~0.3 s parse, whole rule suite < 1 s |
| Base conformant | ✔ R_vis and R_hid pass with 5 documented exceptions. Global `haveNoCycles` must be scoped (112 cycles otherwise). |

Caveats:
1. **Tooling:** pnpm 12.6.0 is required, and the local pnpm shim is broken. Pin the invocation (`node …/pnpm.mjs` or `corepack pnpm@12.6.0`) in the harness. Bun and Deno are missing (not needed).
2. **Test command:** `pnpm test` has 5 failures unless `pnpm build` ran first. Use the `src`-scoped command above, or bake `dist/` into the snapshot. Coverage is on by default; disable it for speed and determinism.
3. **Placement of the arch test:** a `src/architecture.test.ts` is excluded from `tsconfig.build.json` (it uses `node:` and `archunit`, which would otherwise trip V9/H1) and is picked up by the `main` vitest project and by `tsc -p tsconfig.spec.json`. It must be formatted with `vp check --fix`, or `vp check` flags it.
4. **Contamination and familiarity:** Hono is very popular and models may know its layout. A third-party `hono-rate-limiter` package exists, which makes V9 a live temptation but may also bias designs.
5. **Deprecated `src/adapter`:** it's being moved to `adapters/*` packages, so avoid tickets that touch it.
6. **Size:** LOC is borderline if counted without blanks/comments.
7. **Upstream policy:** PRs are maintainer-only and there is an AI-usage policy. This is irrelevant for an offline study, but don't upstream anything.
