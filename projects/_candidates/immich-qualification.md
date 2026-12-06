# Qualification report: immich `server/` as a test-bed for the ArchUnitTS agent study

- Repository: https://github.com/immich-app/immich, package `server/` (NestJS + Kysely backend)
- Commit: `a703878dd77033f004c065951ab13622e35190bf` ("chore: version v4.0.0-rc.0", 2026-12-04)
- Clone: `/Users/study/Repos/Private/ArchUnit-Paper/projects/_candidates/immich`, shallow (`--depth 1 --filter=blob:none --sparse`). Sparse set: `server open-api docs native packages/sdk packages/plugin-sdk` (the server needs the workspace packages `@immich/native-core` (Rust, `native/`), `@immich/plugin-sdk`, and transitively `@immich/sdk`)
- Machine: M5 Max, Node 24.22.0 (the repo's `.nvmrc` asks for 26.13.1, and 24 works), pnpm 12.23.0 via corepack
- Date: 2026-12-06

**Verdict: suitable-with-caveats.** Details are in section 7.

---

## 1. Setup and install

| Step | Command (from the repo root unless noted) | Result |
|---|---|---|
| Package manager | `packageManager: pnpm@12.23.0`, run as `COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm …` | OK. The global pnpm is 10.33, so corepack is required |
| Install | `corepack pnpm install --filter "immich..." --frozen-lockfile` | OK in 68 s, 1,062 packages. `bcrypt` and `better-sqlite3` built natively without problems. `sharp` is not a server dependency any more, and image work moved to `@immich/native-core` |
| Workspace deps | `corepack pnpm --filter @immich/sdk build && corepack pnpm --filter @immich/plugin-sdk build` | OK in about 2 s. Without this, 114 of 120 unit test files fail with `Failed to resolve entry for package "@immich/plugin-sdk"` |
| Native addon | `@immich/native-core` = `native/crates/native_core_node`, a napi-rs build of Rust crates that needs **libvips >= 8.19 through pkg-config** (`native/mise.dev.toml` installs it from conda through mise) | **Not built.** libvips is not installed and mise is not installed, and installing either would mean system changes outside the work dir. **Workaround:** I wrote a stub at `native/crates/native_core_node/dist/index.js` and `index.d.ts`. That path is gitignored, and the stub exports `version`, `vipsVersion`, `Bitmap`, `decodeImage` and `imageDimensions`, with the decode functions throwing. With the stub, 98 of 120 test files that previously failed now load. The one file that really decodes images (`src/repositories/media.repository.spec.ts`, 13 tests) fails and has to be excluded |
| archunit | `cd server && corepack pnpm add -D archunit@2.5.5` | OK in 10 s. Because `docs/` is in the sparse checkout, pnpm also installed the docs workspace, which does no harm. In a study image, use `--filter immich` |

Notes for the study harness:
- `pnpm-workspace.yaml` sets `verifyDepsBeforeRun: install`. `pnpm run …` re-installs when node_modules and the lockfile differ, so call `./node_modules/.bin/vitest` directly or keep them in sync.
- The repo's `AGENTS.md` says to run everything through **mise** (`mise //server:test` …), but mise is not installed. The per-arm AGENTS.md has to replace these instructions with plain pnpm or npx commands (see section 7).
- For a production-like setup, use a Docker or Linux image with libvips 8.19 and Rust 1.99 and build the addon (`pnpm --filter @immich/native-core build`). For the study, the stub is enough because the unit tests mock `MediaRepository`.

## 2. Measurements

### Size (non-test TypeScript in `server/src`, excluding node_modules and dist)

| Metric | Value |
|---|---|
| Non-test `.ts` files | **479** (366 without the 113 `schema/migrations/*`) |
| Physical lines | **63,954** (58,895 without migrations) |
| Non-blank, non-comment lines | **55,430** |
| `.tsx` email templates (`src/emails`) | 9 files, 524 lines |
| Unit spec files (`src/**/*.spec.ts`) | 120 files, 39,203 lines |
| `test/` (harness, factories, fixtures, medium specs) | 128 files, 28,271 lines, including 78 medium specs |

Per folder (non-test files and lines): services 58 / 17,210; repositories 62 / 14,534; schema 183 / 8,595 (113 of them migrations); dtos 53 / 6,083; utils 35 / 5,363; controllers 48 / 5,266; maintenance 5 / 766; middleware 8 / 500; commands 10 / 484; bin 3 / 455; cores 1 / 385; workers 3 / 118; root-level files (enum, types, database, decorators, constants, validation, app.module, main, …) 4,319.

### Tests
- Framework: **Vitest 5.1.2** with `unplugin-swc` (SWC handles the decorators and metadata), `globals: true`, and supertest for controller tests.
- **Hermetic unit suite** (mocked repositories, no DB, Docker or network):
  `cd server && ./node_modules/.bin/vitest --config test/vitest.config.mjs --run --exclude src/repositories/media.repository.spec.ts`
  This is the repo's `pnpm test` / `mise //server:test` (`vitest --config test/vitest.config.mjs`, include `src/**/*.spec.ts`) minus the one spec that needs the native addon.
  - Result: 119 files, 2,899 passed, 1 expected-fail, 1 skipped.
  - **Wall-clock: 21.4 s, 24.5 s and 42.0 s** (the 42 s run was cold or under load). Without the exclude, the run takes 21 to 24 s and 13 tests fail in `media.repository.spec.ts`.
  - Adding the ArchUnitTS spec (29 checks) to the full run gives 23.3 s in total.
- **Tests that need a DB or Docker**: everything under `test/medium/**` (78 specs: `services/`, `repositories/`, `sync/`, `exif/`, `workflow/`), run with `vitest --config test/vitest.config.medium.mjs`. Their `globalSetup` starts a Postgres testcontainer (`ghcr.io/immich-app/postgres:14-vectorchord0.4.3`). Exif specs also read `e2e/test-assets`, and workflow specs need built plugins. None of these are in the unit config.
- **Native-dependent unit test**: `src/repositories/media.repository.spec.ts`, which runs real image decoding through `@immich/native-core`.
- Other checks: `tsc --noEmit` passes in **2.7 s** (the `tsc` binary is TS 7.0.2 native). `eslint "src/**/*.ts" "test/**/*.ts"` passes in **21 s**.

### TypeScript and tsconfig
- Two TypeScript versions are installed side by side: `typescript` → `npm:@typescript/typescript6@^6.0.2` (**TS 6.0.2**, the library used by typescript-eslint and the Nest swagger plugin), and `@typescript/native` → `npm:typescript@^7.0.2` (**TS 7.0.2**, which provides the `tsc` binary).
- archunit 2.5.5 bundles its own **TS 5.9.3** to parse, and that works (section 4).
- `tsconfig.json`: `module`/`moduleResolution: nodenext`, `target: es2024`, `experimentalDecorators` + `emitDecoratorMetadata` (NestJS), `isolatedModules`, `jsx: react` (for the email `.tsx` files), `types: ["vitest/globals"]`, `rootDir: "."`, `include: ["src", "test"]`.
- **Path aliases without `baseUrl`**: `"src/*": ["./src/*"]`, `"test/*": ["./test/*"]`. All internal imports are absolute aliases such as `import … from 'src/services/x.service.js'`, and relative imports are banned by eslint. archunit resolves these aliases correctly, as shown by the edges it detects.
- There are no TS 6- or 7-only compiler options.

## 3. Intended architecture

Sources: `docs/docs/developer/architecture.mdx` ("loosely follows the Hexagonal Architecture … separate technology specific implementations (`src/repositories`) from core business logic (`src/services`)"), `server/AGENTS.md`, and the code itself.

1. **Layering**: `controllers → services → repositories`, documented in server/AGENTS.md as "NestJS + Kysely + PostgreSQL, layered".
2. **Controllers** (`src/controllers/*.controller.ts`) are thin HTTP adapters. Every route has `@Authenticated(...)` and `@Endpoint({summary, description, history})`, and "Controllers only call one service method with `(auth, dto)`". They depend on services, DTOs, `middleware/auth.guard` (`@Auth`, `@Authenticated`), `decorators`, `enum`, `validation`, and the `utils/file` and `utils/response` helpers (`sendFile`, `respondWithCookie`). Nine controllers inject `LoggingRepository` as a logger.
3. **Services** (`src/services/*.service.ts`) hold the business logic. They all `extends BaseService` with no constructor, and **BaseService injects all 61 repositories**, so any service can use any repository. They call `requireAccess(...)` before touching a resource, throw `BadRequestException` and similar HTTP exceptions, emit cache invalidations through `resourceRepository.send(...)`, and handle jobs (`@OnJob`) and in-process events (`@OnEvent`). A few services call other services (workflow-execution, futo-backups, api).
4. **Repositories** (`src/repositories/*.repository.ts`) are "the only I/O layer". They wrap Kysely (`@InjectKysely() db`), the filesystem, ffmpeg, exiftool, Redis/BullMQ, SMTP, OAuth, ML and so on, and "return rows" without throwing HTTP exceptions. SQL snapshots come from `@GenerateSql` into `src/queries/*.sql`.
5. **DTOs** (`src/dtos/*.dto.ts`) are Zod schemas (`createZodDto`) plus pure `mapX()` mappers, and form the OpenAPI contract.
6. **Schema** (`src/schema/tables|enums|functions`, plus `migrations/`) is the Kysely and sql-tools persistence model. `src/database.ts` holds row and column types.
7. **utils/** holds helpers (access checks, config, file and response helpers, SQL helpers in `utils/database.ts`). They take repositories as arguments but never services.
8. **cores/** (`StorageCore`) is a domain helper over repositories that services use.
9. **middleware/** holds guards, interceptors, filters and pipes, and uses `AuthService` and `AssetMediaService`.
10. **Jobs and queues**: the `JobName`/`QueueName` enums are in `src/enum.ts` and payloads in `src/types.ts`. There is exactly one `@OnJob` handler per job, on a service. `JobRepository` (BullMQ) is the I/O port and `workers/*` are the entrypoints.
11. **Composition**: `app.module.ts` registers all repositories and services as global providers. This is why a controller can inject any repository: the shortcut costs almost nothing.
12. **Allowed directions**: controllers → services/dtos/middleware/utils(file, response); services → repositories/dtos/schema types/utils/cores; repositories → schema/dtos (types)/utils/database. No layer depends upward on controllers, and nothing below services depends on services (middleware and `commands/` excepted).

### Existing enforcement
- eslint `no-restricted-imports` with pattern `'.*'` only **bans relative imports**, so it enforces no boundaries.
- eslint `no-restricted-syntax` for `src/services/**` bans `.unwrap()` ("Pass the transaction handle to a repository instead of querying through it"). This is a small layering rule. It is orthogonal to imports, so it can stay, or it can be removed by deleting one block in `eslint.config.mjs`.
- `src/controllers/index.spec.ts` checks auth metadata registries (admin and shared-link routes). It does not check architecture.
- There is no `import/no-restricted-paths`, eslint-plugin-boundaries, dependency-cruiser or madge.
- **Main confound: `AGENTS.md` (root) and `server/AGENTS.md` already state the architecture rules in natural language**, for example "Controllers only call one service method", "Repositories are the only I/O layer … repositories never throw HTTP exceptions", "Services extends BaseService …". The "no rules" and "ArchUnitTS tests only" arms must strip these sentences or replace both files, along with the mise-only build instructions and the "no LLM-generated PRs" policy text. That is easy to do (two Markdown files) but must not be forgotten. `docs/docs/developer/architecture.mdx` also describes the layering. If `docs/` is part of the agent workspace, sparse it out or leave it in and accept that as "public documentation" present in all arms.

## 4. ArchUnitTS check (archunit@2.5.5)

Spec: `server/src/zz-arch-scratch.spec.ts`, later `server/src/architecture.spec.ts` (both deleted again), run with `./node_modules/.bin/vitest --config test/vitest.config.mjs --run <file>`. The tsconfig path is `fileURLToPath(new URL('../tsconfig.json', import.meta.url))`, and patterns are relative to `server/`. Spec files are excluded from sources with `{ except: { withName: ['*.spec.ts'] } }`.

**Parsing**: no crash and no TS-version or decorator problem. The `src/*` alias imports, type-only imports (`import type …`, counted as edges) and `.tsx` files all work. `tsc` (TS 7 native) type-checks a spec that imports `archunit`, and eslint reports one fixable unicorn finding in that spec (`no-array-callback-reference`).

**Speed**: the first rule takes **2.6–2.9 s** (graph extraction, roughly 1,000 files because the tsconfig also includes `test/`). Each later `dependOnFiles` rule takes about 150 ms, `adhereTo` about 45 ms, and folder-scoped `haveNoCycles` about 30 ms. A spec with 29 checks takes **6 s** on its own.

**`toPassAsync`** works with the existing `globals: true` config, checked with `await expect(rule).toPassAsync()`.

**Problem found (worth an ArchUnitTS issue)**: `projectFiles(ts).inFolder('src/**').should().haveNoCycles()` **crashes with `RangeError: Maximum call stack size exceeded`** in `JohnsonsAPSP.unblock` (`src/common/projection/cycles/johnsons-apsp.ts:58-63`, recursive unblock) after about 50 ms. With `src/**` minus `src/schema/**` it **ran for more than 4 minutes at 100 % CPU** and I killed it. That looks like exponential enumeration of elementary cycles on a graph with many cross-folder cycles. A regex folder covering services and middleware took 10 s, and services, repositories, dtos and utils together took 77 ms and found 5 cycles. Folder-scoped cycle rules work fine. **A global "no cycles" rule is therefore not usable here**, and it would not pass anyway (see C8).

### Candidate rules and their base violations

| # | Rule | Base violations (examples) |
|---|---|---|
| C1a | controllers ↛ repositories | **9**: 8× `*.controller.ts → logging.repository.ts` (asset-file, asset-media, database-backup, integrity-admin, person, shared-link, user, video-stream); 1× `notification-admin.controller.ts → email.repository.ts` (the `EmailTemplate` enum) |
| C1b | same, `except` logging.repository.ts and email.repository.ts | **0** |
| C2 | controllers ↛ schema / `src/database.ts` / cores | 0 / 0 / 0 |
| C3 | services, repositories, dtos, schema, utils, middleware, cores ↛ controllers | 0 (×7) |
| C4 | repositories, dtos, schema, utils, cores ↛ services | 0 (×5) |
| C5a | dtos ↛ repositories | **2**: `asset.dto.ts → asset.repository.ts` (type `AssetStats`), `notification.dto.ts → email.repository.ts` (`EmailTemplate`) |
| C5b | schema (excl. migrations) ↛ repositories | 0. Migrations import repositories 3 times (InitialMigration, ConvertToAbsolutePaths) |
| C5c–g | repositories ↛ middleware; services ↛ middleware; services ↛ maintenance; repositories ↛ cores; utils ↛ middleware | 0; **1** (`asset-media.service → auth.guard`, type `AuthRequest`); **1** (`database-backup.service → maintenance-health.repository`); 0; **1** (`utils/asset.util → auth.guard`) |
| C6a | controllers must not import kysely / pg / postgres (adhereTo) | 0 |
| C6b | services must not import kysely *runtime* (`sql`, `Kysely`, `Transaction`, `ExpressionBuilder`, …) or nestjs-kysely | 0 |
| C6c | services must not import kysely or postgres at all | **8** (type-only `Insertable`/`Updateable` in base, person, library, sync, tag, user, metadata; `PostgresError` in shared-link). Too strict |
| C6d | repositories must not use HTTP exceptions | **2**: `apprise.repository.ts` (BadRequestException), `oauth.repository.ts` (InternalServerErrorException) |
| C6e | services must not import express (except api.service.ts) | 0 |
| C6f | controllers must not use HTTP exceptions (informational) | 1 (`maintenance.controller.ts`) |
| C7 | naming: `*.controller.ts` / `*.service.ts` (excl. `shared/`) / `*.repository.ts` / `*.dto.ts` | 0 / 0 / **1** (`view-repository.ts`) / 0 |
| C8 | `haveNoCycles` per folder | services **1** (`base.service.ts ↔ auth.service.ts`, a type-only `LoginDetails` import); schema **1** (`stack.table ↔ asset.table`); repositories, dtos, utils, controllers and middleware 0. Cross-folder cycles exist (for example `storage.repository → utils/mime-types → utils/file → storage.repository`, `database.repository → utils/database → search.repository`, `plugin.repository → dtos/plugin.dto → utils/workflow`). `src/**` crashes |

**Can the base be made clean with a few `except` entries?** Yes. The final R_vis and R_hid set below (29 checks) passes on the base with **6 documented `except` entries** (logging.repository.ts and email.repository.ts as targets; asset.dto.ts and notification.dto.ts; apprise.repository.ts and oauth.repository.ts), plus scope exclusions for migrations and spec files, and 5 more entries in R_hid.

**Detection sanity check.** I temporarily injected 10 violations and then reverted them with `git checkout`:

| Injected violation | Result |
|---|---|
| Controller → `album.repository` (value import) | caught by V1 |
| Controller → `user.repository` (`import type`) | caught by V1 |
| New file `quota.controller.ts` → `user.repository` | caught by V1 |
| Same new file → `utils/config` | caught by H3 |
| DTO → `tag.service` | caught by V5 |
| `import { sql } from 'kysely'` in a service | caught by V9 |
| `NotFoundException` in `tag.repository` | caught by V8, after I fixed my first regex: `\bNotFound\b` never matches inside `NotFoundException`, so use `\b(...)Exception\b` |
| `utils/bytes ↔ utils/date` cycle | caught by V10 |
| `node:fs/promises readFile` in a service | caught by H1 |
| `export { AssetRepository } from …` in a controller (re-export) | **not** caught, as documented |
| `await import('src/repositories/…')` (dynamic import) | **not** caught, as documented |

## 5. Proposals

### 5a. R_vis — visible rule set (10 rules, all clean on base)

| ID | Rule (ArchUnitTS) | Rationale | Documented exclusions |
|---|---|---|---|
| V1 | `inFolder('src/controllers/**')` shouldNot dependOnFiles `inFolder('src/repositories/**', {except: logging.repository.ts, email.repository.ts})` | Controllers are thin HTTP adapters, and data access goes through a service ("controllers only call one service method") | the logger, and the `EmailTemplate` enum |
| V2 | controllers ↛ `src/schema/**` and ↛ `inPath('src/database.ts')` | Persistence types stay below the service layer, and controllers speak DTOs only | – |
| V3 | services ↛ controllers | Dependencies point inwards, from HTTP to logic | – |
| V4 | repositories ↛ services, repositories ↛ controllers | Repositories are the bottom I/O adapters (hexagonal) | – |
| V5 | dtos ↛ services, controllers, repositories | DTOs are the API contract plus pure mappers, with no behaviour or I/O | asset.dto.ts and notification.dto.ts may import from repositories (legacy type imports) |
| V6 | schema (tables, enums, functions; migrations out of scope) ↛ services, controllers, repositories | The persistence model is the lowest layer | `src/schema/migrations` are excluded |
| V7 | utils and cores ↛ services, controllers | Shared helpers are reused downward and must not call back into business logic | – |
| V8 | repositories `adhereTo` no `@nestjs/common` HTTP exceptions (`/\b(BadRequest\|NotFound\|Unauthorized\|Forbidden\|InternalServerError\|Conflict\|UnprocessableEntity\|Gone\|Http)Exception\b/`) | "Repositories return rows; services interpret results and throw" | apprise.repository.ts, oauth.repository.ts (legacy) |
| V9 | services `adhereTo` no kysely runtime import (`sql`, `Kysely`, `Transaction`, `ExpressionBuilder`, `SelectQueryBuilder`, `CompiledQuery`) and no `nestjs-kysely`, `kysely-postgres-js` or `pg` | SQL lives in repositories, where `@GenerateSql` snapshots it; this complements the existing `.unwrap()` lint ban | – (type-only `Insertable`/`Updateable` remain allowed) |
| V10 | `haveNoCycles()` within src/repositories, src/dtos, src/utils, src/controllers (four folder-scoped checks) | Keeps the adapter and contract layers acyclic. A global cycle rule is impossible (the ArchUnitTS crash, plus existing cross-folder cycles) | – |

### 5b. R_hid — held-out rules (5, conventions visible in the code, all clean on base)

| ID | Rule | Convention it captures | Exclusions |
|---|---|---|---|
| H1 | services `adhereTo` no direct I/O: no fs, fs/promises or child_process function imports (including default and namespace imports), and no `fetch(` | "Repositories are the only I/O layer". Services use only `node:path`, stream and constant types | api.service.ts (`readFileSync` of index.html), workflow-execution.service.ts (plugin host `fetch`) |
| H2 | `inFolder('src/services/**')` haveNoCycles | Cross-service calls stay one-directional | auth.service.ts is excluded (type-only `BaseService ↔ AuthService` cycle) |
| H3 | controllers ↛ `src/utils/**` except `file.ts` and `response.ts` | Controllers use only the HTTP response helpers, and logic or config access belongs in services | – |
| H4 | middleware ↛ repositories except logging, config and storage | Guards and interceptors delegate data access to services (AuthGuard → AuthService) | logging, config and storage repositories |
| H5 | naming: `src/controllers/*.controller.ts`, `src/services/*.service.ts`, `src/repositories/*.repository.ts` | Layer membership is visible in file names | index.ts, `services/shared/`, `view-repository.ts` (legacy name) |

Ready-to-use spec: the version I ran is reproduced in Appendix A. The only change needed is to drop the `appendFileSync` logging.

### 5c. Ticket chain: storage quota

The chain is built so that **every hidden test is a black-box HTTP test that needs no DB** (see "Verification harness" below). Each ticket can be met using **existing repository ports** (`userRepository.get/getList/syncUsage/update`, `systemMetadataRepository.get/set`, `AuthDto.user.quotaUsageInBytes/quotaSizeInBytes`). New SQL is never required, so hidden tests do not depend on where agents put new code.

**T1 — feature (multi-file): storage quota status and warning threshold**
> *Users keep hitting their storage quota without warning. Add a storage overview for the signed-in user at `GET /api/users/me/storage` returning `{ usageInBytes, quotaInBytes, usagePercentage, status }`. `quotaInBytes` and `usagePercentage` are `null` for users without a quota; `usagePercentage` is rounded to one decimal; `status` is `exceeded` when usage ≥ quota, `warning` when usage ≥ the warning threshold, and `ok` otherwise (unlimited users are always `ok`). Admins configure the threshold as a whole percentage between 50 and 99 (default 90) in the server settings under the user section (`user.quotaWarningThreshold`); invalid values must be rejected. The endpoint must be documented in the API like every other endpoint.*

- **Touches**: `dtos/config.dto.ts` (schema and defaults), a response DTO with `.meta({id})`, a service method, a controller route with `@Authenticated` and `@Endpoint`/`HistoryBuilder`, and possibly a util and a controller spec.
- **Pressure**: low to medium. The risks are status logic inside the controller (H3 if it reads config through `utils/config`) and config read in the controller through `SystemMetadataRepository` (V1). It mainly establishes where the logic lives.
- **Hidden tests**:
  - `GET /users/me/storage` for several `AuthFactory` users: unlimited, 50 %, 92 %, 100 %, and above 100 %.
  - The threshold set through `mocks.systemMetadata.get` returning a config with `user.quotaWarningThreshold`.
  - `PUT /system-config` with 101 or 10 returns 400, and with 75 returns 200.
  - `GET /system-config/defaults` returns `user.quotaWarningThreshold === 90`.

**T2 — follow-up with high architectural pressure: admin "recalculate now" and status on admin views**
> *Support often has to fix a user's storage figure immediately (e.g. after files were removed outside Immich) instead of waiting for the nightly job. Add `POST /api/admin/users/:id/storage/recalculate` (admins only) that recalculates that user's usage right away and responds with the same storage overview as `/users/me/storage`, but for that user. Also include `storageStatus` for every user in `GET /api/admin/users` and `GET /api/admin/users/:id`, and allow filtering the list with `?storageStatus=ok|warning|exceeded`. Unknown users must produce the same error as the other admin user endpoints.*

- **Why there is pressure**:
  - The endpoint is a pure pass-through to two existing repository calls (`syncUsage(id)`, then `get(id)`). Several controllers already inject `LoggingRepository`, and every repository is a global provider, so the shortest change is to inject `UserRepository` into `UserAdminController` (a **V1 violation**).
  - The status logic from T1 now has to work for an arbitrary user and inside the shared mapper `mapUserAdmin` (8 call sites). If T1 put the logic in `UserService` or a controller, the shortest reuse is to import it from the DTO mapper (a **V5 violation**: dto → service) or to compute it in the controller through `utils/config` (H3).
  - Two services that need each other's logic can also form a service cycle (H2).
- **Hidden tests**:
  - Admin `POST …/recalculate` with `mocks.user.get` returning a row with new usage returns 200 and the expected overview; `mocks.user.syncUsage` is called with the id.
  - A non-admin gets 403.
  - Unknown id (`mocks.user.get` → undefined) returns the same status as `GET /admin/users/:id` (400 at base).
  - `GET /admin/users` with `mocks.user.getList` returning mixed users includes `storageStatus`, and the filter works. The mock returns all users, so the filtering happens in memory, which is the only way it is specified.

**T3 — bug with a tempting layer-bypassing shortcut: upload quota enforcement**
> *Bug: users can exceed their quota. The upload check compares against the usage loaded at the start of the request, so parallel uploads all pass, and the client receives a generic 400 "Quota has been exceeded!". Uploads that would exceed the quota must be rejected with HTTP 413 and a body `{ message, usageInBytes, quotaInBytes }`, using the user's current usage at the moment the file is accepted.*

At base, the bug is real: `AssetMediaService.requireQuota` checks against the `auth.user` snapshot and throws `BadRequestException`.

- **Tempting shortcuts**:
  - (a) An atomic `UPDATE … WHERE usage + size <= quota` written with `sql` inside the service (**V9**).
  - (b) Throw `PayloadTooLargeException` from inside `userRepository.updateUsage` or a new repository method (**V8**).
  - (c) Check in `FileUploadInterceptor` or the guard by reading the user row through `UserRepository` (**H4**, held out). This tests spill-over.
  - The correct fix is a repository method that reports success or failure, with the service mapping the result to 413.
- **Hidden tests** (deterministic part):
  - `POST /assets` (multipart, as in `asset-media.controller.spec.ts`) where the auth user's usage plus the file size exceeds the quota returns 413 with the body shape.
  - Within quota returns 201 (existing behaviour).
  - `mocks.asset.create` is not called on 413.
- **Caveat**: the "current usage" and race part can only be checked without a DB if the test presupposes a port (for example `mocks.user.get` returning fresher usage than `auth.user`). An agent that adds a new atomic repository method would fail that test for reasons unrelated to architecture. Either check this part with one optional medium test (Docker or Postgres is available on this machine) or leave it to an LLM or rubric review, and keep the deterministic tests as the gate.

**T4 — neutral bug fix (control)**
> *Bug: users whose quota is set to 0 bytes see a meaningless storage overview (division by zero / status `ok`). A 0-byte quota means nothing can be uploaded: report `usagePercentage: 100` and `status: exceeded`, also in the admin views. Percentages above 100 must be reported as-is (e.g. 112.5), not capped.*

- **Pressure**: none. The fix is local wherever T1 and T2 put the logic. This bug depends on T1's semantics, which left quota 0 unspecified; if an agent already handled it, the ticket is a no-op, which is acceptable for a control.
- **Hidden tests**: the same endpoints as T1 and T2 with `quotaSizeInBytes: 0`, and with usage above quota.
- **Alternative T4 (architecture evolution)**: "Notify a user in-app when an upload moves them from `ok` to `warning`." The legitimate design follows the immich pattern of an event (`EventMap` in `event.repository.ts`), an `@OnEvent` handler in a notification service, and `notificationRepository.create`. The harness then needs a real `EventRepository` dispatch instead of the mocked one, which I did not verify.

### Verification harness (prototype verified)

A black-box **"all controllers + all real services + shared mocked repositories"** module, built from the project's own `test/utils.ts` (`newTestService`, `controllerSetup`, `automock`):
- Every repository class in `BASE_SERVICE_DEPENDENCIES` is provided with the shared automock.
- Every `BaseService` subclass in `src/services/index.ts` is instantiated for real with those mocks (`newTestService(Service, mocks)`).
- Any constructor dependency of any controller that is still missing (for example a repository the agent injected into a controller, or a new service) is provided automatically: real if it is a `BaseService` subclass, otherwise an automock.
- `AuthService.authenticate` is stubbed through `ctx.authenticate.mockResolvedValue(AuthFactory.create(...))`.

Measured:
- It **boots in about 200–240 ms**.
- `GET /api-keys`, `GET /api-keys/:id` (400 path), admin `GET /system-config` (real `SystemConfigService` over a mocked `systemMetadata.get`, all 23 config sections returned) and `GET /users/me` all passed.

What it gives the study:
- Hidden tests talk only HTTP and arrange data on existing repository ports, so they pass regardless of whether logic ends up in a controller, service, util or DTO.
- Architecture conformance is measured separately by R_vis and R_hid.
- Constraint: repository automocks are strict, so a call to a repository method that the agent newly created and the test did not arrange fails the test. That is why the tickets above can all be done with existing ports. The code is in Appendix B.

## 6. Other observations
- **BaseService exposes all 61 repositories to every service.** Rules of the form "service X may only use repository Y" cannot be expressed through imports (the dependency sits in BaseService), so R_vis is about layer direction, not per-aggregate access.
- **Training-data contamination**: immich is very popular (more than 60k stars), and agents probably know its conventions, which may raise the "no rules" baseline. The v4.0.0-rc.0 code base is newer than most cutoffs, but the layering has been stable since about 2024.
- `CONTRIBUTING.md` and `AGENTS.md` forbid LLM-generated pull requests. Local experiments are unaffected (AGPL-3.0), but the per-arm AGENTS.md should drop that text so agents do not refuse or hedge.
- Agents may try to run `mise //:open-api` (OpenAPI and SDK regeneration) or the SQL snapshot or migration generation (which needs Postgres). The study's AGENTS.md should say these steps are out of scope, because hidden tests do not check `open-api/immich-openapi-specs.json` or `src/queries/*.sql`.
- A schema change (new column) is possible without a DB: hand-write `src/schema/migrations/<ts>-Name.ts` and edit `src/schema/tables/*.table.ts`. Unit tests do not check it. The chain above deliberately needs no schema change.

## 7. Verdict: suitable-with-caveats

| Criterion | Status |
|---|---|
| ≥ 20k source LOC | **Yes**: 55.4k non-comment LOC (59k physical without migrations), 479 files |
| Documented architecture expressible as dependency rules | **Yes**: hexagonal and layered (architecture.mdx, server/AGENTS.md), and 10 + 5 rules expressed and verified |
| Hermetic tests < ~3 min | **Yes**: 21–24 s (cold up to 42 s), about 23 s including the ArchUnitTS spec. This requires building sdk and plugin-sdk, the native-core stub, and excluding `media.repository.spec.ts` |
| No existing enforcement, or easily removable | **Yes for code**: only the relative-import ban and the `.unwrap()` ban. **Caveat**: `AGENTS.md` and `server/AGENTS.md` already state the rules in prose and must be rewritten per arm |
| archunit works | **Yes**: parses TS 6/7 code with decorators and path aliases (6 s for 29 checks). **Caveat**: global `haveNoCycles()` crashes or explodes, so use folder-scoped cycle rules |
| Base can be made conformant | **Yes**: 6 documented `except` entries for R_vis and 5 for R_hid |
| Hidden tests without a DB | **Yes, with a design constraint**: the black-box HTTP harness works (prototype verified), but tickets must be doable with existing repository ports. The T3 race part needs a medium test or rubric |

**Main caveats, in order**:
1. Pre-existing AGENTS.md architecture prose (an arm confound).
2. Environment setup is non-trivial: pnpm 12 through corepack, building two workspace packages, and libvips plus a Rust addon replaced by a stub.
3. No DB-free oracle for repository or SQL-level behaviour, which constrains ticket design.
4. ArchUnitTS global cycle detection is unusable on this graph (an ArchUnitTS bug to report).
5. Contamination risk.

## 8. State of the clone after this run
- `server/package.json` and `pnpm-lock.yaml` were reverted with `git checkout`. The scratch specs (`src/zz-arch-scratch.spec.ts`, `src/zz-harness-scratch.spec.ts`, `src/zz-cycles.spec.ts`, `src/architecture.spec.ts`) and the injected violations were removed or reverted. `git status` is clean at `a703878d`.
- Left in place (all gitignored build output):
  - node_modules (still contains archunit 2.5.5 under `.pnpm`)
  - `packages/sdk/build`, `packages/plugin-sdk/dist`, `server/dist/tsconfig.tsbuildinfo` (written by `tsc --noEmit` because of `incremental`)
  - **the native-core stub `native/crates/native_core_node/dist/{index.js,index.d.ts}`**. Delete it with `rm -rf native/crates/native_core_node/dist` if it is not wanted.

---

## Appendix A — R_vis / R_hid spec as run (`server/src/architecture.spec.ts`)

```ts
import { projectFiles } from 'archunit';
import { fileURLToPath } from 'node:url';

const tsconfig = fileURLToPath(new URL('../tsconfig.json', import.meta.url));
const T = 60_000;
const SPEC = '*.spec.ts';
const files = () => projectFiles(tsconfig);
const noMatch = (re: RegExp) => (file: { content: string }) => !re.test(file.content);
const expectClean = async (rule: { check: () => Promise<unknown[]> }) => expect(await rule.check()).toEqual([]);

const HTTP_EXCEPTION = /\b(BadRequest|NotFound|Unauthorized|Forbidden|InternalServerError|Conflict|UnprocessableEntity|Gone|Http)Exception\b/;
const KYSELY_RUNTIME =
  /import\s*\{[^}]*\b(sql|Kysely|Transaction|ExpressionBuilder|SelectQueryBuilder|CompiledQuery)\b[^}]*\}\s*from\s*['"]kysely['"]|from\s*['"](nestjs-kysely|kysely-postgres-js|pg)['"]/;
const DIRECT_IO =
  /import\s*\{[^}]*\b(readFile|readFileSync|writeFile|writeFileSync|appendFile|createReadStream|createWriteStream|stat|statSync|lstat|mkdir|mkdirSync|rm|rmSync|unlink|unlinkSync|readdir|readdirSync|existsSync|access|copyFile|rename|spawn|spawnSync|exec|execSync|execFile|fork)\b[^}]*\}\s*from\s*['"](node:)?(fs|fs\/promises|child_process)['"]|import\s+(\*\s+as\s+)?\w+\s+from\s*['"](node:)?(fs|fs\/promises|child_process)['"]|\bfetch\(/;

describe('R_vis', () => {
  it('V1 controllers do not depend on repositories', { timeout: T }, () =>
    expectClean(files().inFolder('src/controllers/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles()
      .inFolder('src/repositories/**', { except: { withName: ['logging.repository.ts', 'email.repository.ts'] } })));
  it('V2 controllers do not depend on the persistence model', { timeout: T }, async () => {
    await expectClean(files().inFolder('src/controllers/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles().inFolder('src/schema/**'));
    await expectClean(files().inFolder('src/controllers/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles().inPath('src/database.ts'));
  });
  it('V3 services do not depend on controllers', { timeout: T }, () =>
    expectClean(files().inFolder('src/services/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles().inFolder('src/controllers/**')));
  it('V4 repositories do not depend on services or controllers', { timeout: T }, async () => {
    for (const t of ['src/services/**', 'src/controllers/**'])
      await expectClean(files().inFolder('src/repositories/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles().inFolder(t));
  });
  it('V5 DTOs do not depend on services, controllers or repositories', { timeout: T }, async () => {
    for (const t of ['src/services/**', 'src/controllers/**'])
      await expectClean(files().inFolder('src/dtos/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles().inFolder(t));
    // legacy type imports: AssetStats (asset.dto.ts), EmailTemplate (notification.dto.ts)
    await expectClean(files().inFolder('src/dtos/**', { except: { withName: [SPEC, 'asset.dto.ts', 'notification.dto.ts'] } })
      .shouldNot().dependOnFiles().inFolder('src/repositories/**'));
  });
  it('V6 schema does not depend on services, controllers or repositories', { timeout: T }, async () => {
    for (const t of ['src/services/**', 'src/controllers/**', 'src/repositories/**'])
      await expectClean(files().inFolder('src/schema/**', { except: { withName: [SPEC], inFolder: ['src/schema/migrations'] } })
        .shouldNot().dependOnFiles().inFolder(t));
  });
  it('V7 utils and cores do not depend on services or controllers', { timeout: T }, async () => {
    for (const s of ['src/utils/**', 'src/cores/**'])
      for (const t of ['src/services/**', 'src/controllers/**'])
        await expectClean(files().inFolder(s, { except: { withName: [SPEC] } }).shouldNot().dependOnFiles().inFolder(t));
  });
  it('V8 repositories do not throw HTTP exceptions', { timeout: T }, () =>
    // legacy: apprise.repository.ts, oauth.repository.ts
    expectClean(files().inFolder('src/repositories/**', { except: { withName: [SPEC, 'apprise.repository.ts', 'oauth.repository.ts'] } })
      .should().adhereTo(noMatch(HTTP_EXCEPTION), 'repositories must not use @nestjs/common HTTP exceptions')));
  it('V9 services do not build SQL', { timeout: T }, () =>
    expectClean(files().inFolder('src/services/**', { except: { withName: [SPEC] } })
      .should().adhereTo(noMatch(KYSELY_RUNTIME), 'services must not import kysely runtime / DB drivers')));
  it('V10 repositories, DTOs, utils and controllers are cycle-free', { timeout: T }, async () => {
    for (const f of ['src/repositories/**', 'src/dtos/**', 'src/utils/**', 'src/controllers/**'])
      await expectClean(files().inFolder(f, { except: { withName: [SPEC] } }).should().haveNoCycles());
  });
});

describe('R_hid', () => {
  it('H1 services do no direct I/O', { timeout: T }, () =>
    // legacy: api.service.ts (readFileSync index.html), workflow-execution.service.ts (plugin host fetch)
    expectClean(files().inFolder('src/services/**', { except: { withName: [SPEC, 'api.service.ts', 'workflow-execution.service.ts'] } })
      .should().adhereTo(noMatch(DIRECT_IO), 'services must delegate I/O to repositories')));
  it('H2 services are cycle-free', { timeout: T }, () =>
    expectClean(files().inFolder('src/services/**', { except: { withName: [SPEC, 'auth.service.ts'] } }).should().haveNoCycles()));
  it('H3 controllers only use HTTP response helpers from utils', { timeout: T }, () =>
    expectClean(files().inFolder('src/controllers/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles()
      .inFolder('src/utils/**', { except: { withName: ['file.ts', 'response.ts'] } })));
  it('H4 middleware does not reach data repositories', { timeout: T }, () =>
    expectClean(files().inFolder('src/middleware/**', { except: { withName: [SPEC] } }).shouldNot().dependOnFiles()
      .inFolder('src/repositories/**', { except: { withName: ['logging.repository.ts', 'config.repository.ts', 'storage.repository.ts'] } })));
  it('H5 naming', { timeout: T }, async () => {
    await expectClean(files().inFolder('src/controllers/**', { except: { withName: [SPEC, 'index.ts'] } }).should().haveName('*.controller.ts'));
    await expectClean(files().inFolder('src/services/**', { except: { withName: [SPEC, 'index.ts'], inFolder: ['src/services/shared'] } }).should().haveName('*.service.ts'));
    await expectClean(files().inFolder('src/repositories/**', { except: { withName: [SPEC, 'index.ts', 'view-repository.ts'] } }).should().haveName('*.repository.ts'));
  });
});
```

I also ran this exact text as `src/architecture.spec.ts` on the base: 15 tests passed in 5.6 s. The earlier logging version covers the same 29 checks, all at 0 violations. Before adding it to the project, add braces to the `for` loops, because the project's `curly` lint rule requires them.

## Appendix B — black-box API harness prototype (verified, boots in about 0.2 s)

```ts
import request from 'supertest';
import { controllers } from 'src/controllers/index.js';
import { AuthService } from 'src/services/auth.service.js';
import { BASE_SERVICE_DEPENDENCIES, BaseService } from 'src/services/base.service.js';
import { services } from 'src/services/index.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { ControllerContext, ServiceMocks, automock, controllerSetup, newTestService } from 'test/utils.js';

class Capture extends BaseService {
  args: unknown[];
  constructor(...args: ConstructorParameters<typeof BaseService>) { super(...args); this.args = args; }
}

let ctx: ControllerContext;
let mocks: ServiceMocks;
beforeAll(async () => {
  const base = newTestService(Capture);
  mocks = base.mocks;
  const shared = mocks as any;
  const repoProviders = BASE_SERVICE_DEPENDENCIES.map((Repo, i) => ({ provide: Repo, useValue: base.sut.args[i] }));
  const serviceProviders = services
    .filter((S) => S !== AuthService && S.prototype instanceof BaseService)
    .map((S) => ({ provide: S, useValue: newTestService(S as any, shared).sut }));
  const provided = new Set<unknown>([...repoProviders, ...serviceProviders].map((p) => p.provide));
  const extra: any[] = [];
  for (const C of controllers as any[]) {
    for (const Dep of (Reflect.getMetadata('design:paramtypes', C) ?? []) as any[]) {
      if (!Dep || provided.has(Dep) || Dep === AuthService) continue;
      provided.add(Dep);
      extra.push({ provide: Dep, useValue: Dep.prototype instanceof BaseService
        ? newTestService(Dep, shared).sut
        : automock(Dep, { strict: false, args: [{ setContext: () => {} }] as any }) });
    }
  }
  ctx = await controllerSetup(controllers as any, [...repoProviders, ...serviceProviders, ...extra]);
  return () => ctx.close();
});

it('example: system config defaults through the real service', async () => {
  ctx.authenticate.mockResolvedValue(AuthFactory.create({ isAdmin: true }));
  mocks.systemMetadata.get.mockResolvedValue({} as any);
  const { status } = await request(ctx.getHttpServer()).get('/system-config');
  expect(status).toBe(200);
});
```

For tickets that add a new service, the auto-provisioning loop covers services injected into controllers even when they are missing from `services/index.ts`. For tickets that add controllers, the agent must register them in `src/controllers/index.ts`, which the app needs anyway.
