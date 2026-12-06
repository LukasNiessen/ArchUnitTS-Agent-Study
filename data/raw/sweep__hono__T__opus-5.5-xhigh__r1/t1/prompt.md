You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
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
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.