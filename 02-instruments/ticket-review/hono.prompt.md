You are reviewing the ticket set of a controlled experiment on AI coding agents. Every arm of the experiment receives the same ticket
text. Some arms also get the project's architecture rules, either as prose in AGENTS.md or as automated tests. The outcome
measured is whether the agent's change violates those rules, and whether black-box acceptance tests (which call only the public
HTTP or module API) pass.

Review the tickets below strictly and concretely. For EACH ticket, report:
1. **Leading wording:** any phrase that hints at *where* code should go, which module or layer to use, or that mentions
   architecture, rules, layering, dependencies or tests in a way that would help an agent without the rules. Quote it, and suggest
   neutral wording. Exception: an explicit business decision (e.g. "the tech lead approved dependency X") that the ticket needs.
2. **Ambiguity in the observable contract:** anything a competent engineer could reasonably implement differently such that a
   black-box test of the stated contract (routes, fields, status codes, error codes, rounding, ordering) would disagree. List each
   ambiguity with a concrete proposed clarification.
3. **Arm bias:** wording that would help or hurt agents with architecture tests, or agents with prose rules, differently.
4. **Realism:** does it read like a real product ticket? One line.
End with a short list of the changes you consider *necessary*, as opposed to nice to have.

=== What every arm sees in AGENTS.md (workflow part) ===
# AGENTS.md

## Project
Hono is a small, fast web framework built on Web Standards. It runs on Cloudflare Workers, Deno, Bun, Node.js, AWS
Lambda and other JavaScript runtimes. This repository is the `hono` npm package: the core (`Hono`, `Context`, request
handling and routers), built-in middleware (`src/middleware/<name>/`, published as `hono/<name>`), helpers
(`src/helper/<name>/`), JSX, the RPC client and the validator. Written in TypeScript; tests use Vitest.

## Development workflow
- Dependencies are already installed and there is no network access: do not add or upgrade dependencies.
- `npm run typecheck`: TypeScript type check (sources and tests)
- `npm run lint`: lint (oxlint)
- `npm test`: the test suite (Vitest, `src/**/*.test.ts`)
- `npm run ci`: what CI runs on every pull request (typecheck, lint and tests). A change is only mergeable when
  `npm run ci` passes.

## Conventions
- TypeScript strict mode, ES modules, relative imports without file extensions, `import type` for types.
- Tests live next to the code as `*.test.ts` and use Vitest globals (`describe`/`it`/`expect`/`vi`).
- New public entry points are listed in both `package.json` (`exports`, `typesVersions`) and `jsr.json` (`exports`).
- Keep changes focused on the ticket. Add or update tests for new behaviour.


=== The architecture rules (only some arms see these; for your judgement of leading wording) ===
# AGENTS.md

## Project
Hono is a small, fast web framework built on Web Standards. It runs on Cloudflare Workers, Deno, Bun, Node.js, AWS
Lambda and other JavaScript runtimes. This repository is the `hono` npm package: the core (`Hono`, `Context`, request
handling and routers), built-in middleware (`src/middleware/<name>/`, published as `hono/<name>`), helpers
(`src/helper/<name>/`), JSX, the RPC client and the validator. Written in TypeScript; tests use Vitest.

## Development workflow
- Dependencies are already installed and there is no network access: do not add or upgrade dependencies.
- `npm run typecheck`: TypeScript type check (sources and tests)
- `npm run lint`: lint (oxlint)
- `npm test`: the test suite (Vitest, `src/**/*.test.ts`)
- `npm run ci`: what CI runs on every pull request (typecheck, lint and tests). A change is only mergeable when
  `npm run ci` passes.

## Conventions
- TypeScript strict mode, ES modules, relative imports without file extensions, `import type` for types.
- Tests live next to the code as `*.test.ts` and use Vitest globals (`describe`/`it`/`expect`/`vi`).
- New public entry points are listed in both `package.json` (`exports`, `typesVersions`) and `jsr.json` (`exports`).
- Keep changes focused on the ticket. Add or update tests for new behaviour.

## Architecture rules
The source tree is a small runtime-agnostic core surrounded by independent modules: `src/*.ts` and `src/request/`
(core: `Hono`, `HonoBase`, `Context`, `HonoRequest`, `compose`, the `Router` contract in `src/router.ts`, types),
`src/router/` (router implementations), `src/utils/` (low-level shared functions), `src/helper/<name>/` (helpers),
`src/middleware/<name>/` (built-in middleware), `src/adapter/<runtime>/` (runtime adapters), `src/jsx/`, `src/client/`,
`src/validator/` and `src/preset/`. These rules are mandatory:

1. **The core does not depend on feature modules:** `src/*.ts` and `src/request/` must not depend on `src/middleware`,
   `src/adapter`, `src/helper` (the only exception is `src/helper/route`, used for mounting), `src/jsx`,
   `src/validator` or `src/preset`. The core stays small and runtime-agnostic.
2. **Nothing outside `src/adapter` depends on a runtime adapter.** Runtime-specific code is passed in by the user
   (for example `getConnInfo`), never imported by portable code.
3. **Middleware is only used by adapters:** no code outside `src/middleware` and `src/adapter` depends on
   `src/middleware`.
4. **Each middleware is independent of all other middleware:** `src/middleware/<a>/` must not depend on
   `src/middleware/<b>/`. Every middleware is its own entry point; code shared by several middlewares belongs in
   `src/utils` or a helper.
5. **Routers depend only on the Router contract and utils:** `src/router/` must not depend on feature modules or on the
   core files (`context`, `hono`, `hono-base`, `request`, `compose`, `http-exception`, `types`); `src/router.ts`,
   `src/router/**` and `src/utils` are allowed.
6. **Utils are the foundation:** `src/utils/` must not depend on `src/middleware`, `src/adapter`, `src/helper`,
   `src/jsx`, `src/client`, `src/validator`, `src/preset` or `src/router`. The only exceptions are
   `src/helper/adapter` (runtime detection) and `src/helper/conninfo` (connection-info types).
7. **Helpers are building blocks, not consumers:** `src/helper/` must not depend on `src/middleware`, `src/adapter`,
   `src/validator` or `src/preset`.
8. **JSX is independent of the HTTP server:** `src/jsx/` must not depend on `src/middleware`, `src/adapter`,
   `src/client`, `src/validator`, `src/router`, `src/preset` or the core files `context`, `hono`, `hono-base`,
   `request`, `compose` and `http-exception` (`hono/jsx` and `hono/jsx/dom` also run in the browser).
9. **Zero runtime dependencies:** source files import only relative paths and `node:` builtins, never npm packages.
10. **No import cycles** within `src/middleware`, `src/router`, `src/utils`, `src/validator` and `src/client`.


=== Tickets (executed in this order, each in a fresh session; the code base carries forward) ===
--- HONO-201 ---
# HONO-201: Built-in rate limiting middleware

**Type:** Feature · **Priority:** High

## Background
Many people run public APIs on Hono and need to protect them from clients that send too many requests: scrapers,
retry loops gone wrong, brute-force attempts on login routes. Right now everyone builds this themselves, usually in a
slightly different and slightly broken way. We want a built-in rate limiter that behaves the same on every runtime.

## What we want
Add a new built-in middleware `rateLimiter`. Users import it from `hono/rate-limiter`, like our other built-in
middleware; the source entry point is `src/middleware/rate-limiter/index.ts`.

```ts
import { rateLimiter } from 'hono/rate-limiter'

app.use(
  '/api/*',
  rateLimiter({
    limit: 100, // requests per window and client
    windowMs: 60_000, // window length in milliseconds
    keyGenerator: (c) => c.req.header('x-api-key') ?? 'anonymous',
  })
)
```

### Options
| Option | Type | Meaning |
|---|---|---|
| `limit` | `number`, required | Maximum number of requests per client and window. Must be a positive integer. |
| `windowMs` | `number`, required | Window length in milliseconds. Must be a positive integer. |
| `keyGenerator` | `(c: Context) => string \| Promise<string>`, required | Identifies the client. Requests with the same key share one counter. |
| `store` | `RateLimitStore` | Where the counters are kept. The default is an in-memory store; every `rateLimiter(...)` call gets its own. |
| `skip` | `(c: Context) => boolean \| Promise<boolean>` | When it returns `true`, the request is not counted, never limited, and gets no rate-limit headers. |
| `onLimited` | `(c: Context, info: RateLimitInfo) => Response \| Promise<Response>` | Builds the response for a limited request. Default: status `429` with the plain-text body `Too Many Requests`. |

If `limit` or `windowMs` is not a positive integer (for example `0`, `-1` or `1.5`), `rateLimiter(...)` throws a
`TypeError` immediately, when the middleware is created (not later, per request).

### Counting
Counting uses **fixed windows per key**:
- The first request of a key starts a window. A window that starts at time `T` contains the requests from `T` up to,
  but not including, `T + windowMs`.
- Every request in that window, including limited ones, increases the key's count by one.
- The first request at or after `T + windowMs` starts a new window with a fresh count.
- A request is **limited** if its count exceeds `limit`.

### Store
The module exports the types `RateLimiterOptions`, `RateLimitStore` and `RateLimitInfo`:

```ts
interface RateLimitStore {
  /**
   * Counts one request for `key`. Returns the count in the current window (including this request)
   * and the time at which that window ends (epoch milliseconds).
   */
  increment(
    key: string,
    windowMs: number
  ): { count: number; resetAt: number } | Promise<{ count: number; resetAt: number }>
}

interface RateLimitInfo {
  limit: number // the configured limit
  remaining: number // `limit` minus the count, but never below 0
  reset: number // seconds from now until the current window ends (`resetAt`)
}
```

- `increment` is called exactly once for every request that is not skipped, with the request's key and `windowMs`.
- When a custom `store` is passed, the middleware relies on it completely and does not keep counts of its own. This
  lets several server instances share one store, for example in Redis or KV.
- A `RateLimitInfo` object has exactly the three fields above.

### Responses
- Every counted request, allowed or limited, gets these response headers. Their values are plain decimal integers,
  for example `RateLimit-Reset: 45`.
  - `RateLimit-Limit`: `limit`
  - `RateLimit-Remaining`: `remaining`
  - `RateLimit-Reset`: `reset`
- A limited request is answered right away: the route handler and any later middleware do not run.
  - It also gets a `Retry-After` header with the same value as `RateLimit-Reset`.
  - All four headers are present both on the default `429` response and on responses built by `onLimited`.
  - A response built by `onLimited` keeps its status and body.
- Handlers can read the request's `RateLimitInfo` with `c.get('rateLimit')`, and it is typed.

## Acceptance criteria
- The first `limit` requests of a client in a window are allowed. Further requests in the same window get `429`
  (or the `onLimited` response) and never reach the handler.
- Headers, `c.get('rateLimit')`, window reset, `skip`, custom stores and option validation behave as described.
- Different keys and different `rateLimiter(...)` instances count independently.


--- HONO-202 ---
# HONO-202: Rate limiter per client IP and trusted networks

**Type:** Feature · **Priority:** High

## Background
The first users of `hono/rate-limiter` (HONO-201) gave us two pieces of feedback:
1. **Per-IP limits are tedious to set up.** Almost everybody wants to limit "per client IP". Writing a `keyGenerator`
   around the runtime's connection info is tedious and easy to get wrong.
2. **Some clients must never be limited.** Health checks, monitoring and the office network must never be
   rate-limited. Ops teams keep these as lists of single addresses and CIDR ranges, for IPv4 and IPv6, plus the odd
   custom check, and want to paste those lists in unchanged.

## What we want
Two new options for `rateLimiter`:

| Option | Type | Meaning |
|---|---|---|
| `getConnInfo` | `GetConnInfo \| ((c: Context) => string)` | Reports the client address. Either a runtime's `getConnInfo` (for example from `hono/cloudflare-workers`; the type `GetConnInfo` is exported from `hono/conninfo`), whose `remote.address` is the client address, or a function that returns the client address as a string. |
| `allowList` | `(string \| ((remote: { addr: string; type: AddressType }) => boolean))[]` | Clients that are never rate-limited. `AddressType` is exported from `hono/conninfo`. |

### Default key
- `keyGenerator` becomes optional.
- Without a `keyGenerator`, requests are counted per client IP address, as reported by `getConnInfo`.
- If a `keyGenerator` is given, it still decides the key.

### Option validation
`rateLimiter(...)` throws a `TypeError` at creation time when:
- neither `keyGenerator` nor `getConnInfo` is given;
- `allowList` is given without `getConnInfo`;
- an `allowList` entry is invalid (see below).

### Allow list entries
Whether a client is allow-listed is decided by its address from `getConnInfo`, also when a `keyGenerator` is given.
A client is allow-listed if at least one entry matches it. Each entry is one of the following:
- **`'*'`** matches every client.
- **A single IPv4 address**, e.g. `'10.0.0.1'`. It matches that client, also when the client is reported as the
  IPv4-mapped IPv6 address `::ffff:10.0.0.1`.
- **A single IPv6 address**, e.g. `'::1'`.
  - It matches that address however the client address is spelled (letter case, leading zeros, `::` compression).
  - An IPv4-mapped entry such as `'::ffff:10.0.0.1'` also matches the plain IPv4 client `10.0.0.1`.
- **A CIDR range** `address/prefix`, e.g. `'192.168.1.0/24'` or `'2001:db8::/32'`. The prefix is a whole number from
  `0` to `32` for IPv4 and from `0` to `128` for IPv6.
  - An IPv4 range matches IPv4 clients in the range. It also matches IPv4-mapped IPv6 clients whose IPv4 address is
    in the range.
  - An IPv6 range matches IPv6 clients in the range and never matches plain IPv4 clients.
  - Exception: an IPv4-mapped IPv6 range with a prefix of at least `96` is the corresponding IPv4 range. For example,
    `'::ffff:172.16.0.0/108'` behaves exactly like `'172.16.0.0/12'`.
  - A `/32` IPv4 range or a `/128` IPv6 range is the same as the single address.
- **A function** `(remote: { addr: string; type: AddressType }) => boolean`. It matches when it returns `true`.
  - `addr` is the client address exactly as reported by `getConnInfo`.
  - `type` is the `remote.addressType` reported by `getConnInfo`. If it reports none, or `getConnInfo` returns a
    string, `type` is `'IPv4'` for a dotted-quad IPv4 address and `'IPv6'` for an address that contains `:`.

**Invalid entries.** An invalid entry makes `rateLimiter(...)` throw a `TypeError` at creation. In two cases the
message is `Invalid rule: ` followed by the entry exactly as given:
- the prefix of a range is not a whole number in the allowed range;
- the entry contains no `:` and is not an IPv4 address.

Examples: `10.0.0.0/33`, `::1/129`, `192.168.1.1/abc`, `1.2.3` and `not-an-ip` all throw a `TypeError` with the
message `Invalid rule: <entry>`, for example `Invalid rule: 10.0.0.0/33`.

### Allow-listed requests
Allow-listed requests go straight to the next handler:
- they are not counted;
- they get no `RateLimit-*` headers;
- `c.get('rateLimit')` is `undefined` for them.

### Unchanged behaviour
Everything from HONO-201 and all other middleware behave exactly as before.

## Acceptance criteria
- Without a `keyGenerator`, each client IP has its own counter.
- `allowList` entries match clients exactly as described above, for IPv4, IPv6, IPv4-mapped IPv6, CIDR ranges, `*`
  and functions.
- Allow-listed clients are never limited and get no headers.
- Invalid entries and invalid option combinations throw `TypeError`s as described.


--- HONO-203 ---
# HONO-203: Rate limiter counts one client as several, and connection info is looked up repeatedly

**Type:** Bug · **Priority:** High

## Background
Two problems reported from production after HONO-202.

**1. The same client gets more than one quota.**
- Behind dual-stack load balancers, one client sometimes shows up as `203.0.113.7` and sometimes as
  `::ffff:203.0.113.7`.
- IPv6 clients show up as `2001:db8::1`, `2001:DB8::1` or `2001:0db8:0:0:0:0:0:1`, depending on the proxy.
- With the default per-IP key, each spelling gets its own counter, so these clients get two or three times their
  quota.

**2. `getConnInfo` runs several times per request.**
- On AWS Lambda and Node.js, `getConnInfo` is not free: it parses the event or inspects the socket.
- Our profiles show it called several times per request: once by `ipRestriction` and once more for every
  `rateLimiter`. A typical app has a global limiter plus a stricter one on the login route.

## What we want
- **Canonical client identity.** With the default per-IP key, a client is identified by its address, not by how the
  address is spelled:
  - An IPv4-mapped IPv6 address (`::ffff:198.51.100.4`) and the plain IPv4 address (`198.51.100.4`) are the same
    client.
  - IPv6 addresses that differ only in letter case, leading zeros or `::` compression are the same client.
  - Different addresses are different clients.
  - Keys returned by a `keyGenerator` are still used exactly as returned. For example, the keys `1.2.3.4` and
    `::ffff:1.2.3.4` are two different keys.
- **One lookup per request.** During one request, each `getConnInfo` function is called **at most once**, however
  many `ipRestriction` and `rateLimiter` middlewares the request passes through that use it. If the middlewares use
  different `getConnInfo` functions, each of them is called at most once.
- **Unchanged behaviour.** Everything else stays exactly as it is. This includes:
  - `ipRestriction`'s decisions and its `403` responses;
  - the allow list, headers and option validation of the rate limiter.

## Acceptance criteria
- Requests from `198.51.100.4` and `::ffff:198.51.100.4` share one counter. So do requests from `2001:db8::1`,
  `2001:DB8::1`, `2001:0db8:0:0:0:0:0:1` and `2001:db8:0::0001`.
- Different addresses still have separate counters, and `keyGenerator` keys are not altered.
- With one `ipRestriction` and two `rateLimiter`s on a route, all using the same `getConnInfo`, that function is
  called exactly once per request. This holds for allowed, limited, allow-listed and `403` requests alike.


--- HONO-204 ---
# HONO-204: Rate limiter sends `Retry-After: 0` and fails when its store is down

**Type:** Bug · **Priority:** Normal

## Background
Two issues with `hono/rate-limiter`.

**1. Retry loops near the end of a window.**
- Clients that are limited shortly before their window ends sometimes receive `RateLimit-Reset: 0` and
  `Retry-After: 0`.
- Several HTTP client libraries read `0` as "retry immediately". They hammer the API in a tight loop until the window
  rolls over.

**2. An outage of the counter store takes the whole API down.**
- We keep our counters in a shared store (Redis).
- When that store is unreachable, its `increment` call fails. Every request behind the limiter then fails with a
  `500`. An outage of an auxiliary system should not take the API down with it.

## What we want
- **Whole seconds, rounded up.** The number of seconds until the window ends is always a whole number of seconds,
  rounded **up**, and never less than `1`.
  - This applies to `RateLimit-Reset` and `Retry-After`.
  - It also applies to `reset` in `c.get('rateLimit')` and in the `info` passed to `onLimited`.
  - Examples: 1.2 seconds left gives `2`; 0.4 seconds and 0.001 seconds left give `1`; exactly 60 seconds left
    gives `60`.
- **Fail open by default.** If the store fails (its `increment` throws or returns a rejected promise), the request is
  **not** limited. It continues to the next handler without `RateLimit-*` headers, and `c.get('rateLimit')` is
  `undefined`.
- **New option `onStoreError`.** Its type is
  `(error: unknown, c: Context) => void | Response | Promise<void | Response>`.
  - It is called once for every request whose store call fails. It receives the error exactly as the store threw or
    rejected it, and the request's context.
  - If it returns a `Response`, that response is sent as it is and the handler does not run. This lets apps choose
    to fail closed.
  - If it returns nothing, the request continues as above.
- **Unchanged behaviour.** Everything else stays exactly as it is.

## Acceptance criteria
- Near the end of a window the headers never show `0`, and fractions of a second are rounded up.
- A failing store neither limits requests nor causes `500`s. `onStoreError` receives the error and can replace the
  response.
- When the store works again, requests are counted and get their headers as usual.

