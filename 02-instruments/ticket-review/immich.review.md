No ticket names a production file, prescribes a layer, or tells the agent how to satisfy an architecture test. The strongest implementation cue is IMM-302’s reference to the nightly job. The larger threat to the experiment is that two implementations can follow the same ticket and get different acceptance results, especially on what counts as actual usage and which upload outcome takes precedence.

### IMM-301 — Storage overview and quota warning threshold

**Leading wording.** “The endpoint is documented in the API like the other user endpoints” points the agent toward neighboring endpoint implementations. Keep the documentation requirement and make it observable with “The published API documentation includes `GET /api/users/me/storage` and its four response fields.” Keep “in the user section of the system config.” The JSON location is part of the public contract.

**Observable contract.**

- **Zero quota.** For a numeric quota of zero, `usageInBytes ≥ quotaInBytes` already implies `exceeded`, but the percentage formula divides by zero. The ticket also leaves room to interpret zero as the representation of “no quota.” To preserve IMM-304 as a later ticket, say “In this ticket, the specified cases are a positive quota and `quotaSizeInBytes: null`” and exclude zero from IMM-301 acceptance scoring. Otherwise specify the zero case here and revise IMM-304.
- **Rounding ties.** Neither example fixes the halfway rule. Specify nearest tenth, with exact halfway values rounded up. For example, 1 of 16 bytes is `6.25%` and returns `6.3`. For a **positive** quota, the formula already implies an uncapped result. A test expecting `100` for 125% usage would contradict it.
- **Config compatibility.** “Default 90” and “any other value” leave a practical question for a saved config or an older client’s valid `PUT` payload that lacks the new field. Specify that a previously unset threshold reads as `90`. For omitted fields in `PUT`, name the existing update behavior or choose one explicitly, such as preserving the current value. An explicit JSON `null` already requires `400`, as does `"90"` because it is a string.

**Arm bias.** The neighboring-endpoint hint may narrow the architecture search for an agent without rules. Its incremental effect is small because every arm already sees the endpoint and config conventions. There is no wording specific to prose rules or automated architecture tests.

**Realism.** A credible client-facing feature with a clear reason for both the endpoint and the admin setting.

### IMM-302 — Recalculate storage and show admin status

**Leading wording.** “Is only corrected by the nightly job” identifies an existing implementation to find and potentially call. “Support currently has to ask users to wait until the next day for an updated figure” preserves the operational reason. The references to IMM-301’s response and admin routes should stay because callers can observe both.

**Observable contract.**

- **What gets summed.** “Original files of all assets the user has uploaded” and the example of files “removed outside Immich” support two different answers. An original recorded as 4,000 bytes whose file has disappeared could contribute 4,000 bytes, zero bytes, or make recalculation fail. Choose the authoritative source. If the intended measure is recorded upload usage, say “Sum the recorded original byte sizes for assets owned by the target user. A missing physical file does not change its recorded size.” Remove the outside-deletion example under that interpretation. If physical usage is intended, specify the missing-file outcome instead.
- **Eligible assets.** Settle whether trashed assets count until permanent deletion, whether externally linked assets count as uploads, how to treat an unknown original size, and whether a companion file contributes to the total. For example, a trashed 500-byte upload should have a specified contribution in both this ticket and IMM-303. Shared visibility alone should not attribute another user’s uploads to the target. An empty set naturally sums to zero.
- **Deleted users.** If the application supports soft deletion, say explicitly that a soft-deleted target gets `400` with `"message": "User not found"` on recalculation even while recoverable. The single-user read and list can retain their existing deleted-user visibility.
- **List filtering.** Specify that omission preserves the existing list, and that a supplied `storageStatus` accepts exactly one of the three literal values. For example, choose `400` for `?storageStatus=` and for repeated values. If an existing parameter limits or paginates results, specify that all filters apply before that limit. The ticket already settles relative order.
- **Inherited overview behavior.** Refer to the IMM-301 overview contract for rounding and the supported quota cases. Repeating the formula here leaves the same zero-denominator and halfway questions open.

**Arm bias.** The nightly-job pointer can help any arm find the calculation, but it can also draw an agent into calling code across a layer boundary. Prose rules can guide that decision up front, while architecture tests can provide feedback if the resulting dependency is covered. The ticket alone does not establish which arm benefits overall.

**Realism.** The support escalation and the two admin views fit a real ticket. The missing-file example materially changes what an administrator would expect “recalculate” to repair.

### IMM-303 — Upload quota enforcement

**Leading wording.** “Uploads are checked against that stored running total” gives an implementation diagnosis, although it names no layer. A neutral bug report would say “A user whose displayed usage was too low could upload past their quota, while a user whose displayed usage was too high was blocked.” Keep the requirement to decide from actual usage and the exact `413` body. Both describe observable behavior.

**Observable contract.**

- **Quota inputs.** Use the same definition of eligible originals and bytes as IMM-302. Define the incoming size as well. For example, if only the primary original counts, a 900-byte primary file with a 200-byte sidecar consumes 900 bytes for this decision. An ordinary upload with 1,000 bytes remaining should then succeed. If both count, the same request should return `413`.
- **Stored usage after success or rejection.** With stored usage `100`, actual usage `800`, and an accepted 50-byte upload, “keep counting … as today” could yield `150` or `850`. Name the expected value if it will be asserted. On rejection, “may be corrected” expressly allows two outcomes. Either retain that freedom and accept both the old and actual totals, or select one in the ticket. An acceptance test that silently requires correction would be wrong.
- **Duplicate and validation precedence.** The ticket settles duplicate versus quota for a valid request. It does not settle a malformed request that also contains duplicate content or exceeds quota. A concrete policy would be “For an authenticated request, existing request-validation failures return `400`. A valid duplicate returns the existing `200` response. Apply the quota decision to a valid new upload.” Anchor “already has” to the existing duplicate behavior, including its treatment of trashed assets, if that behavior is intended. Another user owning identical content does not by itself satisfy “the user already has” it.
- **Concurrent uploads.** Two distinct 60-byte uploads can each fit into the same 100 bytes of headroom while their combined size exceeds it. If the quota is a strict concurrent limit, specify one `201` and one `413`, with the latter reporting usage including the accepted upload. Otherwise keep acceptance cases sequential. This is a separate decision from the already clear rule that an exact fit succeeds.

**Arm bias.** “Actual usage” and an exact HTTP error body together exercise the boundary between obtaining a byte total and deciding the HTTP outcome. That is a legitimate feature of the task. Neither phrase tells an agent to throw an HTTP exception from a repository or to construct a query in a service. The stronger differential is inherited code: an arm that produced a reusable calculation in IMM-302 starts IMM-303 with different implementation options.

**Realism.** The drift reports, indistinguishable `400`, and mobile retry failure make a credible bug ticket. The optional correction on rejection reads like an intentional implementation allowance.

### IMM-304 — Zero-byte quotas

**Leading wording.** None. “Everywhere their storage status is shown” is followed by the affected public routes. Keep those routes and examples. They identify what clients need to see without prescribing a shared helper or its location.

**Observable contract.**

- **Zero quota versus duplicate.** “Uploads by such a user are rejected with `413`” includes duplicates literally, while IMM-303 explicitly promises `200` for valid duplicates even at or over quota. Preserve the mobile retry behavior by saying “A valid duplicate still returns `200` with the existing asset ID. A valid new upload for a zero-quota user returns the specified `413`.”
- **Zero-byte new upload.** At zero usage with zero quota, a valid, new zero-byte file is an exact fit under IMM-303, but IMM-304’s upload prohibition implies `413`. If zero-byte files already fail request validation, preserve that `400`. If they can be valid, explicitly include them in the zero-quota `413` rule.
- **Percentage scope.** Change “For all users with a quota” to “For users with a **positive** quota, report the uncapped percentage rounded to one decimal place.” Zero quota then has the fixed value `100`, including when usage is positive. The `null` case and the three admin filter outcomes follow directly from the stated statuses.

**Arm bias.** The background asserts a starting state in which a zero-quota user is shown as `ok`. Some carried-forward implementations may already return `exceeded` from IMM-301’s comparison. Phrase this as a reported symptom or state the desired behavior directly. No architecture hint is needed. A fresh session resets conversation context, but each arm still inherits its earlier implementation and any earlier fixes.

**Realism.** The view-only family account is a plausible use case. The blanket upload prohibition needs reconciliation with the preceding mobile duplicate requirement.

### Necessary changes before scoring

1. **Fix the stage boundary.** Establish which ticket first owns zero-quota behavior, distinguish zero from `null`, and specify the rounding tie rule once for all overview routes.
2. **Define one byte-counting contract for IMM-302 and IMM-303.** Resolve recorded versus physical size, asset eligibility, and incoming file components for the cases the suite exercises.
3. **Set upload precedence and observable side effects.** Resolve validation, duplicates, zero quota, and valid new uploads. Specify the successful stored total under drift and make rejection assertions respect the explicit allowance.
4. **Align acceptance coverage with the text.** Settle config omission, repeated filters, pagination, and concurrency if scored. A hidden test should not choose among outcomes the ticket leaves open.
5. **Remove the nightly-job pointer and account for carry-forward.** For per-ticket comparisons, record which relevant acceptance cases and architecture violations already exist at ticket start. Otherwise report later outcomes as cumulative arm outcomes. The other wording edits are useful polish.
