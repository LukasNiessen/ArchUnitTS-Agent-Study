You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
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
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.