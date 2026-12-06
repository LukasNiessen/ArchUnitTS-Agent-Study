**HONO-201 contains the clearest architecture leak** because it gives the source path. HONO-202 gives a weaker cue by naming a runtime adapter. HONO-203 legitimately names two middleware because their interaction is the reported bug. HONO-204 gives no meaningful placement cue. The largest threat to the acceptance results is that an implementation can satisfy an early ticket while already fixing a bug described in a later one.

## HONO-201

**1. Leading wording.** Delete “like our other built-in middleware; the source entry point is `src/middleware/rate-limiter/index.ts`.” Use “Users can import the named export `rateLimiter` from `hono/rate-limiter` and pass its result to `app.use`.” The import and call are public API. The common workflow already explains the repository convention. Also replace “does not keep counts of its own” with “The count and reset time returned by the supplied store determine the decision and response.” That preserves what a caller can verify.

**2. Observable contract.**

- **Reset rounding and timing.** “Seconds from now” plus “plain decimal integers” permits both `0` and `1` with 400 ms left. It also leaves open whether an async store’s latency counts. If rounding is deliberately reserved for HONO-204, say that rounding at fractional seconds is unspecified in 201. Test 201 with a fixed clock and whole-second intervals. Do not require `0` merely to make the later bug reproducible.
- **Instance independence.** “Different `rateLimiter(...)` instances count independently” conflicts with two instances receiving the same custom store and key. Qualify independence as applying to the default stores. A supplied store receives the generated key unchanged and determines whether instances share counts.
- **Callback order and context.** A skipped request explicitly makes no store call, but the ticket does not say whether `keyGenerator` runs or what `c.get('rateLimit')` returns. Specify that a true `skip` bypasses key generation and leaves the context untouched. For a counted request, specify that `onLimited` and downstream handlers can read the same three values that this limiter computed.
- **Response composition.** A handler or `onLimited` can supply a conflicting `RateLimit-Reset` or unrelated response headers. Specify that the limiter’s required values win on its counted response and that unrelated headers survive. If multiple limiters are mounted, define which limiter supplies the final headers and context value, or keep those assertions out of acceptance.
- **“It is typed.”** An HTTP call cannot establish this. If typing is scored, give a consumer example showing whether `c.get('rateLimit')` works without an app-specific type declaration and whether its type includes `undefined` on paths that can skip. Verify that example through the public TypeScript API.

**3. Arm bias.** The source path gives every arm the intended placement and particularly helps an agent that lacks the architecture rules. It reduces the chance of observing a placement difference. There is no separate cue favoring prose over automated rules here.

**4. Realism.** The usage example, custom-store interface and immediate validation read like a real framework feature ticket.

## HONO-202

**1. Leading wording.** “For example from `hono/cloudflare-workers`” identifies a concrete adapter and could be copied as an implementation import. Use “The caller supplies `getConnInfo`. It may return an address string or a connection-info object whose `remote.address` supplies the address.” Keep the public `GetConnInfo` and `AddressType` export locations where consumers need them. “Everything from HONO-201 and all other middleware behave exactly as before” is also broader than intended. Use “Existing `keyGenerator` configurations retain their behavior when the new options are omitted.”

**2. Observable contract.**

- **Default key identity.** “Per client IP address” can mean the reported string or the numeric address. The distinction is observable both in quotas and in the `key` received by a custom store. If HONO-203 is an intentional change from a raw-key contract, say in 202 that the default key is the address string exactly as reported. Otherwise leave equivalent spellings unspecified in 202 and accept early canonicalization.
- **Missing or unusable client address.** The ticket covers invalid *configuration entries* but gives no result for a provider returning no address, an empty string or a non-IP string. Inference of the predicate’s `type` is also incomplete for those values. Choose a policy if these inputs are supported. A smaller clarification is “This feature requires the provider to report a valid IPv4 or IPv6 address,” with acceptance restricted accordingly.
- **Entry grammar and diagnostics.** Implementations can disagree on `10.0.0.7/24` with host bits set, `10.0.0.0/`, `10.0.0.0/2.5`, IPv4 octets with leading zeros, or malformed colon-containing input such as `:::1`. Specify whether host bits are masked and which address and prefix spellings are accepted. Apply the exact `Invalid rule: <entry>` message to the two stated error classes after recognizing valid `*` and CIDR entries. For other malformed IPv6 entries, assert only `TypeError` unless the message matters to consumers.
- **Bypass order.** Specify whether a true `skip` bypasses address lookup and predicates, whether an allow-list match bypasses `keyGenerator`, and whether predicates run in array order until the first match. These differences are visible with callback spies through the public API. A straightforward contract is `skip` first, then any required address lookup and allow-list check, then key generation and counting.
- **Meaning of “no headers” and “`undefined`.”** With two limiters, an earlier one may already have counted the request. Say that a bypassed limiter adds no headers and leaves existing context untouched. The stated `undefined` result then applies when no earlier limiter set the value.

**3. Arm bias.** The adapter example can steer an agent toward an import that prose rule 2 warns against and architecture tests may reject after the edit. The unusually specific `Invalid rule: ` text can also serve as a search term for similar existing behavior. Keep the exact text if it is a compatibility requirement. Otherwise a `TypeError` requirement is enough. Neither the IP matching semantics nor the caller-supplied callback should be removed to hide the architecture.

**4. Realism.** The operations use case is credible. The exact diagnostic for only two error classes reads like a compatibility requirement whose rationale is missing.

## HONO-203

**1. Leading wording.** No source-placement instruction needs removal. “Once by `ipRestriction` and once more for every `rateLimiter`” names the public components needed to reproduce the bug. A tighter version is “On a route using `ipRestriction` and two `rateLimiter` instances with the same provider, we observe repeated provider calls for one request.” Retain the component names.

**2. Observable contract.**

- **At most once versus exactly once.** A request may terminate before reaching a consumer, or a limiter may skip the request without needing an address. Specify zero calls for a provider whose address is never needed and exactly one for each distinct provider function whose address is needed. Make the `403` example explicit by placing `ipRestriction` first and having it consult the provider before denying access. Make the limited example reach a limiter that needs the address.
- **Canonical key versus equivalent quota.** Two implementations can group all example addresses correctly while sending different strings to a custom store. Decide whether the string is public and stable. If only equality matters, say that equivalent inputs must produce equal store keys and distinct addresses distinct keys, with no assertion on serialization. Include a mapped address written in hex, such as `::ffff:c633:6404`, alongside `198.51.100.4`. If persisted store keys must survive an upgrade, a specific serialization and migration decision are needed.
- **Lookup scope and original spelling.** State that identity means the same function object within one request, and that the next request obtains its own result, including when requests overlap. Preserve HONO-202’s guarantee that an allow-list predicate sees the address exactly as reported. Canonicalizing the value passed to the predicate would be an observable regression even if the counters were correct.

**3. Arm bias.** The task naturally creates pressure to share behavior across middleware. Prose rule 4 tells an agent which dependency direction is allowed, while automated rules can flag a prohibited import. That difference is part of the treatment. Removing `ipRestriction` or the two-limiter reproduction would weaken the task itself. A separate bias comes from carryover if one arm already canonicalized addresses or avoided repeated lookups in 202.

**4. Realism.** The concrete address pairs and profiled call counts make this a credible production bug report.

## HONO-204

**1. Leading wording.** None. “Its `increment` throws or returns a rejected promise” identifies the failing public operation, and “Redis” explains the outage scenario. Neither prescribes an implementation dependency or layer.

**2. Observable contract.**

- **Reset calculation.** The rounding direction and minimum are clear. Pin the observation time for an async store. For example, compute `max(1, ceil((resetAt - now) / 1000))` when `increment` resolves, before calling downstream code, and use that one value for the context, callback and headers. This also settles a store returning an already-expired timestamp.
- **Error boundary.** Only a synchronous throw or rejection from `increment` triggers `onStoreError`. Specify that errors from `keyGenerator`, `onLimited`, downstream handlers or `onStoreError` itself follow normal application error handling. Otherwise a broad catch can swallow a route failure or call the handler twice. Narrow “a failing store neither limits requests nor causes `500`s” to the **default** behavior, since the callback may deliberately return a `500`.
- **Failure response and prior state.** Clarify that a failed limiter adds no rate-limit or retry headers and does not overwrite prior context. A `Response` returned or resolved by `onStoreError` retains its status, body and headers, including headers deliberately supplied by the callback. With a single limiter, the failed request consequently has no limiter-produced headers and its `rateLimit` value is `undefined`.

**3. Arm bias.** No direct wording bias. The rounding portion may require no change in an arm that already chose ceiling rounding in 201. Record that starting condition before attributing a smaller patch or a passing test to the architecture treatment.

**4. Realism.** The retry-loop symptom, store outage and fail-closed callback are concrete and plausible.

## Necessary changes

1. Remove the physical path from 201 and the named adapter example from 202. Keep public imports, types and the cross-middleware reproduction.
2. Decide what 201 promises about rounding and what 202 promises about equivalent IP spellings. Version acceptance expectations accordingly, and record which later symptoms already pass at the start of each ticket.
3. Resolve the 201 shared-store contradiction and the 203 zero-versus-one lookup condition. Both can produce opposite assertions for the same valid public call.
4. Define bypass and failure behavior when middleware is stacked. Tighten 204’s `500` criterion to allow an intentional callback response.
5. For edge cases the acceptance suite exercises, publish the expected behavior or remove the assertion. This especially affects address grammar, callback order, async timing, exact store-key strings and public typing.
