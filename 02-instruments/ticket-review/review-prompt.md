You are reviewing the ticket set of a controlled experiment on AI coding agents. Every arm of the experiment receives the same ticket
text. Some arms also get the project's architecture rules, either as prose in AGENTS.md or as automated tests. The outcome
measured is whether the agent's change violates those rules, and whether black-box acceptance tests (which call only the public
HTTP or module API) pass.

Review the tickets below strictly and concretely. For EACH ticket, report:
1. **Leading wording:** any phrase that hints at *where* code should go, which module or layer to use, or that mentions
   architecture, rules, layering, dependencies or tests in a way that would help an agent without the rules. Quote it, and suggest
   neutral wording. Exception: an explicit business decision (e.g. "the tech lead approved dependency X") that the ticket needs.
2. **Ambiguity in the observable contract:** anything a competent engineer could reasonably implement differently such that a
   black-box test of the stated contract (routes, fields, status codes, error codes, rounding, ordering) would disagree. List each
   ambiguity with a concrete proposed clarification.
3. **Arm bias:** wording that would help or hurt agents with architecture tests, or agents with prose rules, differently.
4. **Realism:** does it read like a real product ticket? One line.
End with a short list of the changes you consider *necessary*, as opposed to nice to have.

=== What every arm sees in AGENTS.md (workflow part) ===
{{COMMON}}

=== The architecture rules (only some arms see these; for your judgement of leading wording) ===
{{RULES}}

=== Tickets (executed in this order, each in a fresh session; the code base carries forward) ===
{{TICKETS}}
