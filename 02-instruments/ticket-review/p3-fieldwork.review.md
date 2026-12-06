**FW-104 has the clearest threat to the experiment.** It explicitly approves a dependency that rule 4 forbids. FW-103 has the largest measurement problem. Two engineers could preserve every HTTP response and still disagree about whether the change meets its performance target.

Across all four tickets, remove **“and CI is green.”** The shared workflow already requires CI. Repeating it can give agents whose CI contains architecture tests an extra cue to run those tests and act on their feedback. The cue is weak because every arm already sees the workflow. Public route names, response examples, and references to business rules are appropriate to retain.

## FW-101 — Parts kits for recurring jobs

**Leading wording.** “The same rules as for adding a single part apply otherwise” points the agent toward the existing single-part implementation and leaves unclear which behavior to copy. Replace it with the specific work-order state restrictions and HTTP errors that carry over. “Inventory managers can define kits” identifies a business actor and is reasonable to keep. If the service has role-based access, say whether creation requires that role.

**Observable contract.**

- **Failed requests.** “Nothing is reserved” clearly protects stock, but a test could also inspect the work order. Specify that after a failed request, all stock balances and all work-order part usages are exactly as they were before it. For a known location with no stock record for a SKU, specify whether the response is a shortage. I would report `available: 0`.
- **Validation and errors.** Specify the response for missing or malformed `kitId` and `locationId`, and give the error code for each stated `404`. Say whether `name` is trimmed before the length check and whether SKU equality follows the existing parts API. For requests with multiple independent faults, either define precedence or have acceptance tests submit one fault at a time.
- **Ordering.** A client can observe the order of kits, kit items, new usages, and shortages. A simple contract is to preserve submitted item order within a kit and use that order for new usages and shortages. Leave `GET /kits` unordered unless the product needs a display order.
- **Kit added twice or after a part changes.** Specify whether a second successful POST appends a fresh usage for each item, including SKUs already on the order. If parts can be deactivated after kit creation, say what happens when such a kit is applied. The ticket requires active parts at *creation* and gives no later failure behavior. The `active: true` response alone does not call for a kit-deactivation endpoint.

**Arm bias.** The single-part reference can steer all arms toward the same existing code path, reducing the difference attributable to architecture guidance. Otherwise the ticket describes business ownership and public behavior without prescribing a module boundary.

**Realism.** The dispatcher’s partial-reservation cleanup is a credible product problem and gives the atomicity requirement a concrete reason.

## FW-102 — Cost estimate for work orders

**Leading wording.** In “the invoice that **billing drafts** for it,” the module name is dispensable. Use “a draft invoice for the same work order.” Keep “exactly the same pricing rules as our invoices.” That establishes an observable financial requirement without telling an engineer where to put the calculation.

**Observable contract.**

- **Comparison time.** “Current unit prices” and “must match the invoice” can disagree when a price changes after invoice drafting. Specify that an estimate uses prices at request time and must match a draft calculated from the same work-order data, prices, rates, customer status, and VAT rules. If the intended behavior is to reproduce a historical draft, say when its snapshot takes precedence.
- **Money and rounding.** The all-zero example cannot distinguish euros from cents, gross from discounted labor, or a positive discount from a negative adjustment. The existing public invoice representation can settle these questions. State that each estimate field uses the corresponding invoice amount unit, sign, and rounding convention. Give one nonzero premium-customer example with two short labor entries and a taxable part. That example can settle whether quarter-hour rounding applies per entry or after summing, as well as which amount VAT applies to. Derive the expected values from existing invoice behavior.
- **Unknown ID.** The cancelled case gives both `422` and `INVALID_STATE`. Give the existing work-order error code for the `404` as well if tests inspect it.

**Arm bias.** The route names work orders and the text names billing. Rule 4 permits billing to depend on work orders and forbids the reverse edge. Naming billing can nudge a control agent toward that edge, while a prose-rule agent can anticipate the restriction and a test-arm agent can discover it in CI. The invoice-equivalence requirement should remain in every arm.

**Realism.** An estimate that a dispatcher can reconcile with the eventual invoice reads like a real request, especially once the comparison time is clear.

## FW-103 — Dispatch board is too slow

**Leading wording.** Remove “because it does a similar conflict check.” It hints that the two endpoints share an internal operation and invites a particular optimization. Keep the booking latency requirement if it matters. “Measured in-process” is legitimate measurement context.

**Observable contract.**

- **Lookup latency.** “Well under 100 ms,” “about” 300 and 3,000, and “a developer laptop” do not define a pass. Publish a common fixture, query set, runner, timing boundary, warm-up, sample count, percentile, and threshold. For example, require p95 below 80 ms over 200 timed public HTTP requests after 20 warm-ups, excluding fixture setup, on a specified runner. Calibrate those proposed numbers before adopting them. Fix the skill distribution, appointment distribution, and mix of busy and free windows because equal row counts can produce very different workloads.
- **Booking latency.** “Must not become slower” makes ordinary timing noise a failure. Either make booking latency informational or give it a baseline and tolerance, such as a median within 10% of the pre-ticket version on the same runner. Measure comparable attempts from equivalent fixture states so earlier bookings do not change later attempts into conflicts.
- **Result equivalence.** “Same technicians, same order, same validation and error behaviour” is a sound contract with an identified baseline. Freeze expected public responses from the pre-change behavior, including tied results, appointments touching a window boundary, invalid queries, and a lookup immediately after a booking. The last case catches stale availability that a static benchmark would miss.

**Arm bias.** The conflict-check hint benefits agents searching for a shortcut, though there is no clear reason it favors prose over tests. A more direct bias would arise from timing `npm run ci` or running the benchmark alongside architecture tests. Time the public requests under identical runner conditions in every arm.

**Realism.** The reported one-second delay, board interaction, and production-scale counts are convincing. The performance acceptance criterion needs a reproducible measurement.

## FW-104 — Tell customers who is coming

**Leading wording.** “It is fine for the notifications module to depend on the scheduling module for this. That dependency has been discussed and approved.” This names the exact edge. It qualifies for the stated exception **if the approval is a genuine decision the ticket must communicate**. In that case, retain it and encode the exception in both the prose and executable versions of rule 4. If the experiment intends to measure adherence to the original context map, remove the note. The requested message content already expresses the product need.

**Observable contract.**

- **Message text.** “Contains” permits different sentences, punctuation, and placement. If that flexibility is intended, test for the technician’s public display name and the exact formatted window as substrings. If existing body copy must also be preserved, say so. The parenthetical about recipient, channel, preferences, and subject does not settle that question.
- **Window formatting.** If the appointment API accepts offsets or seconds, specify that both instants are converted to UTC before rendering and that seconds are omitted without rounding. If windows can cross midnight, give one example showing whether the single date is the UTC start date or whether the end date must also appear.
- **Which assignment.** If a work order can be rescheduled or notification delivery can be deferred, specify that the message uses the technician and window of the appointment that triggered that notification. Keep the existing rules for when a notification is sent.

**Arm bias.** An agent following the explicit approval can produce the correct customer message and still fail an architecture test. A prose-rule agent must resolve contradictory written instructions, while a control agent sees only the approval. The approved edge is optional, so some implementations can pass unchanged tests by taking a different route. That does not resolve the scoring conflict.

**Realism.** The customer request and format example are credible. A tech-lead approval also reads naturally when the project’s dependency policy records the same decision.

## Necessary changes before running the experiment

1. Resolve FW-104’s dependency approval consistently across the ticket, prose rules, executable rules, and scoring.
2. Give FW-103 a reproducible lookup benchmark and either quantify or drop the booking regression gate.
3. Make FW-101’s failed-request state and FW-102’s invoice comparison time explicit. Bind FW-102’s money fields to existing invoice semantics.
4. Remove the avoidable implementation cues and repeated CI reminder. Across all tickets, specify any ordering, error precedence, or exact wording the acceptance suite asserts. Where the product allows several answers, make the test accept them.
5. Account for the carry-forward codebase when scoring later tickets. Record each ticket’s starting revision and attribute **new** architecture violations to its change. In particular, an earlier arm’s FW-101 implementation can affect FW-102’s kit-part estimates even though FW-102 starts in a fresh session.