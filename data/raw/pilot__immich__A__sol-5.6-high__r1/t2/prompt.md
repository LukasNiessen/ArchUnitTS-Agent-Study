You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# IMM-302: Recalculate a user's storage now, and show storage status to administrators

**Type:** Feature (follow-up to IMM-301) · **Priority:** High

## Background
The storage figure the server keeps for each user is a running total. It can drift (for example after files were
removed outside Immich or after an interrupted job) and is only corrected by the nightly job. Support regularly has to
tell users "wait until tomorrow". Administrators also want to see at a glance which users are close to or over their
quota.

## What we want
### 1. Recalculate now
`POST /api/admin/users/:id/storage/recalculate` (no body)

- Administrators only: non-administrators get `403`, unauthenticated requests `401`; in both cases nothing changes.
- Recalculates the user's storage usage immediately: the stored usage becomes the total size in bytes of the original
  files of all assets the user has uploaded. Other users' figures are not touched.
- Responds `200` with the storage overview of that user after the recalculation, with exactly these fields:
  `{ "usageInBytes", "quotaInBytes", "usagePercentage", "status" }`
  - `usageInBytes`: the recalculated usage;
  - `quotaInBytes`: the user's quota, `null` if none;
  - `usagePercentage`: `usageInBytes / quotaInBytes × 100` rounded to one decimal place, `null` if no quota;
  - `status`: `exceeded` if `usageInBytes ≥ quotaInBytes`, otherwise `warning` if
    `usageInBytes × 100 ≥ quotaInBytes × user.quotaWarningThreshold`, otherwise `ok`; always `ok` without a quota.
- After the call, `GET /api/users/me/storage` (as that user) and `GET /api/admin/users/:id` (`quotaUsageInBytes`) show
  the recalculated usage.
- Unknown or deleted user → `400` with `"message": "User not found"`. An id that is not a UUID → `400`.

### 2. Storage status in the admin user views
- Every user returned by `GET /api/admin/users` and `GET /api/admin/users/:id` has a new field `storageStatus`
  (`ok` | `warning` | `exceeded`), computed from the user's stored usage (`quotaUsageInBytes`), quota
  (`quotaSizeInBytes`) and the configured `user.quotaWarningThreshold`: `exceeded` if usage ≥ quota, otherwise
  `warning` if usage × 100 ≥ quota × threshold, otherwise `ok`; always `ok` for users without a quota.
- `GET /api/admin/users?storageStatus=ok|warning|exceeded` returns only the users with that status (it combines with the
  existing query parameters; the order of the remaining users does not change). Any other value → `400`.
- A changed `user.quotaWarningThreshold` is reflected immediately.

## Acceptance criteria
- Administrators can recalculate a user's storage usage and get the updated storage overview back.
- The admin user list and the single-user view show `storageStatus`, and the list can be filtered by it.
- Existing behaviour is unchanged.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.