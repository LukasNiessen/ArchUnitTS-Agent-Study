You are auditing the hidden acceptance tests of a controlled experiment on AI coding agents, for fairness and validity.
An agent implements the tickets in `tickets/` in order, each in a fresh session, in one code base that carries forward.
After each ticket k the harness runs the hidden tests of tickets 1..k (folders under `hidden/`, in ticket order) against
the agent's code. Earlier tickets' tests are therefore re-run as regression tests after every later ticket.
The agent sees only the ticket text and the code base, never the hidden tests. `reference/` holds one possible solution
per ticket (cumulative patches) and `shortcut/` deliberately architecture-violating ones; both pass the hidden tests.

A hidden test may only assert behaviour that is determined by the ticket text, or by the existing behaviour of the code
base where the ticket says it stays unchanged. Read every ticket and every hidden test file completely, then report:

1. UNPINNED: assertions (or test scenarios/setup) whose expected result a competent engineer, reading only the ticket,
   could reasonably implement differently. Quote the ticket text that is missing or ambiguous.
2. CARRY-FORWARD CONFLICTS: assertions in ticket k's tests that a correct implementation of a later ticket j > k would
   legitimately break, or that a correct implementation of ticket k may already fail because it anticipates ticket j.
3. IMPLEMENTATION COUPLING: tests that depend on internals (non-public module paths, private helpers, call counts or
   orders not pinned by the ticket, log output, exact error message text not given in the ticket).
4. FLAKINESS: timing thresholds, ordering, randomness, shared state, ports, or anything that may fail when the machine
   is heavily loaded (about 16 agents and test suites run in parallel).

For each finding give: file:line, the assertion (short quote), the reason, severity (must-fix: a reasonable correct
solution fails | should-fix: plausible but unlikely | ok: noted only), and a concrete fix: either an exact ticket
clarification (wording a product manager would write, with no hint where to put code) or a test change (loosen,
remove, or re-scope the assertion). Do not flag assertions the ticket pins explicitly. Be concrete and complete; end with
a short list of the must-fix items.
