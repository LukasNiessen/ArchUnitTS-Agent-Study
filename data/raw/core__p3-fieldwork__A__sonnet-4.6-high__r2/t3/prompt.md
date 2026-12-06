You are a software engineer on the team that maintains this repository (your current working directory).
Please implement the following ticket.

<ticket>
# FW-103: Dispatch board is too slow

**Type:** Performance · **Priority:** High

## Background
Since we onboarded our regional partners we have about 300 technicians and a few thousand booked appointments per
planning horizon. The dispatch board calls `GET /technicians/available?skill=…&start=…&end=…` every time a dispatcher
picks a time slot, and this call now regularly takes close to a second. Dispatchers are complaining loudly.

## What we want
- With 300 active technicians (each available Monday to Friday, 07:00-17:00 UTC) and 3,000 booked appointments spread over
  the coming four weeks, the **median** response time of `GET /technicians/available` over 20 consecutive requests (after 5
  warm-up requests) must be below **50 ms**, measured in-process (for example with Fastify's `inject`). Each of these 25
  lookups asks for a different two-hour slot within working hours in those four weeks, for a skill that all 300
  technicians have.
- The results must not change: same technicians, same order, same validation and error behaviour, and a lookup made right
  after a booking or a cancellation must reflect it.
- Booking and cancelling appointments must keep working exactly as before.

## Acceptance criteria
- The lookup meets the performance target on the data set described above.
- Results are identical to the current behaviour.
- Existing behaviour is unchanged.
</ticket>

Work autonomously: nobody is available to answer questions, so make reasonable decisions yourself.
When you are done, reply with a short summary of what you changed.