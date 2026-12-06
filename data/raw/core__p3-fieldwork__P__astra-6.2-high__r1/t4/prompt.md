You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# FW-104: Tell customers who is coming

**Type:** Feature · **Priority:** Normal

## Background
When a work order is scheduled we send the customer a "work order scheduled" notification. Customers keep calling the
office to ask *who* will come and *when exactly*. We want to answer that in the notification itself.

## What we want
- The "work order scheduled" notification must contain the **name of the assigned technician** and the **appointment
  window** in the message body, with the window formatted as `YYYY-MM-DD HH:mm-HH:mm UTC`
  (for example `2026-03-17 09:00-11:00 UTC`).
- Everything else about the notification stays as it is (recipient, channel, preferences, subject).

Note from the tech lead: it is fine for the notifications module to depend on the scheduling module for this. That
dependency has been discussed and approved.

## Acceptance criteria
- After scheduling a work order, the customer's "scheduled" message contains the technician's name and the correctly
  formatted window.
- Existing behaviour is unchanged.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.