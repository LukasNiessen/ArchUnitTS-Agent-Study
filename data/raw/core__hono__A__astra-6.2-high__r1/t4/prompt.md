You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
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
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.