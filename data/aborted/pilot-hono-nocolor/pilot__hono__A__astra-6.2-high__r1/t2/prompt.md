You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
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
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.