You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# IMM-303: Uploads are checked against a wrong storage figure and fail with an unhelpful error

**Type:** Bug · **Priority:** High

## Background
Several reports about uploads and quotas:

- A user was able to upload well past their quota. Their stored usage figure had drifted far below what they actually
  store, and uploads are checked against that stored running total.
- Another user is blocked although they have plenty of space left: their stored figure is too high.
- When an upload is rejected because of the quota, the API answers `400` with "Quota has been exceeded!". The apps cannot
  tell this apart from a malformed request and cannot show how much space is left.
- The mobile backup re-sends files the server already has. For users who are at their quota these re-uploads now fail,
  instead of being recognised as duplicates as they are for everybody else.

## Expected behaviour
For `POST /api/assets` by a user **with** a quota:

- The decision uses the user's **actual** usage: the total size in bytes of the original files of all assets the user
  has uploaded, regardless of the stored usage figure.
- If actual usage + size of the uploaded file **exceeds** the quota, the upload is rejected with **`413`** and exactly
  this body:
  ```json
  { "message": "Storage quota exceeded", "usageInBytes": 8000, "quotaInBytes": 10000 }
  ```
  where `usageInBytes` is the actual usage before this upload and `quotaInBytes` the user's quota.
- An upload that brings the actual usage **exactly to** the quota is accepted (`201`, as today).
- A rejected upload creates no asset, and the stored usage figure stays as it was (unless it had drifted; then it may
  be corrected to the actual usage).
- Uploading a file the user already has (identical content) is answered as a duplicate, as for every other upload —
  `200` with `{ "status": "duplicate", "id": "<id of the existing asset>" }` — even if the user is at or over the quota.
  No new asset is created.

Users **without** a quota are not limited, whatever their stored figure says. Accepted uploads keep counting towards the
stored usage figure as today, and validation errors in the request are still answered with `400`.

## Acceptance criteria
- Uploads are accepted or rejected based on the actual size of the user's uploaded files.
- Quota rejections are answered with `413` and the body above; duplicates are recognised regardless of the quota.
- Existing behaviour is unchanged otherwise.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.