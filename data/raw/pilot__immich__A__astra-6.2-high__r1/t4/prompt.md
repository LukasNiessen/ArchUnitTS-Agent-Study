You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# IMM-304: Storage overview is wrong for users with a 0-byte quota

**Type:** Bug · **Priority:** Normal

## Background
Some administrators set a user's quota to 0 bytes to stop them from uploading (for example for shared family accounts
that should only view albums). For these users the storage overview makes no sense: the bar in the apps is empty and the
user is shown as "ok", and in the admin user list they do not show up when filtering for users over their quota.

## Expected behaviour
A quota of **0 bytes** means the user's storage is full from the start:

- `GET /api/users/me/storage` for such a user returns `usageInBytes` (the stored usage, as before), `"quotaInBytes": 0`,
  `"usagePercentage": 100` and `"status": "exceeded"`, whatever the usage is (also with 0 bytes used).
- `POST /api/admin/users/:id/storage/recalculate` for such a user returns the recalculated `usageInBytes`,
  `"quotaInBytes": 0`, `"usagePercentage": 100` and `"status": "exceeded"`.
- In `GET /api/admin/users` and `GET /api/admin/users/:id` such a user has `"storageStatus": "exceeded"`, so they are
  listed by `?storageStatus=exceeded` and not by `?storageStatus=ok`.
- Uploads by such a user are rejected with `413` and
  `{ "message": "Storage quota exceeded", "usageInBytes": <actual usage>, "quotaInBytes": 0 }`.

For all users with a quota, `usagePercentage` above 100 is reported as it is, rounded to one decimal place and not
capped (9,000 of 8,000 bytes → `112.5`, 10,000 of 3,000 bytes → `333.3`); such users are `exceeded`.

Users without a quota (`quotaSizeInBytes: null`) keep `"quotaInBytes": null`, `"usagePercentage": null` and
`"status": "ok"`.

## Acceptance criteria
- Users with a 0-byte quota are reported as 100 % and `exceeded` everywhere their storage status is shown.
- Percentages above 100 are not capped.
- Existing behaviour is unchanged otherwise.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.