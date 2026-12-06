You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# IMM-301: Storage overview and quota warning threshold

**Type:** Feature · **Priority:** Normal

## Background
Users with a storage quota only find out that they are full when an upload fails. The apps want to show a storage bar
and warn users early, but today they have to piece the numbers together from `GET /api/users/me` and do the maths
themselves, and there is no way for an administrator to say when "almost full" starts.

## What we want
### 1. Storage overview for the signed-in user
`GET /api/users/me/storage` → `200` with exactly these fields:

```json
{ "usageInBytes": 9200, "quotaInBytes": 10000, "usagePercentage": 92, "status": "warning" }
```

- Any signed-in user (including administrators) may call it, with the usual authentication; without authentication the
  API answers `401`, like every other protected endpoint.
- `usageInBytes`: the storage usage the server records for the user (the value reported as `quotaUsageInBytes` by
  `GET /api/users/me`).
- `quotaInBytes`: the user's quota (`quotaSizeInBytes`), or `null` if the user has no quota.
- `usagePercentage`: `usageInBytes / quotaInBytes × 100`, rounded to one decimal place (1,000 of 3,000 bytes → `33.3`,
  2,000 of 3,000 bytes → `66.7`, 9,200 of 10,000 bytes → `92`). `null` if the user has no quota.
- `status` is one of `ok`, `warning`, `exceeded`:
  - `exceeded` when `usageInBytes ≥ quotaInBytes`;
  - otherwise `warning` when the usage has reached the warning threshold, i.e.
    `usageInBytes × 100 ≥ quotaInBytes × threshold` (computed from the exact byte values, not from the rounded
    percentage);
  - otherwise `ok`. A user without a quota is always `ok`.
- The endpoint is documented in the API like the other user endpoints.

### 2. Warning threshold setting
- New server setting `user.quotaWarningThreshold` in the user section of the system config: a whole percentage between
  **50 and 99** (both inclusive), default **90**.
- It is part of `GET /api/system-config` and `GET /api/system-config/defaults`, and administrators change it with
  `PUT /api/system-config` like any other setting.
- Any other value (below 50, above 99, not a whole number, not a number, `null`) → `400`, and the stored setting stays
  unchanged.
- A changed threshold applies to the storage overview immediately (no restart).

## Acceptance criteria
- `GET /api/users/me/storage` returns the four fields with the values and rounding described above.
- `user.quotaWarningThreshold` defaults to 90, can be set from 50 to 99, and invalid values are rejected with `400`.
- Existing behaviour is unchanged.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.