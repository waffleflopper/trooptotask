# Testing Strategy

## Goal and scope

Detect consequential behavior and boundary regressions at the lowest stable seam that can prove them. Apply this policy when adding, rewriting, pruning or reviewing tests.

There is no repository browser-test suite and no runtime test bypass.

## Behavioral bar

A test must survive behavior-preserving refactors. Before adding or rewriting one, establish:

1. The exact behavior, its independent requirement (an approved contract, bug, accessibility rule or worked example) and the user-visible or caller-visible failure the test detects.
2. An independently derived expected result, and why this public interface or stable seam is the lowest-cost one that can establish it.
3. Why nearby coverage does not already give this protection.

Expected results must be able to disagree with production code. Use known outcomes, independently specified rows or artifacts, and explicit boundary cases. Do not turn the current implementation into its own requirement. Show a failing regression or controlled fault where practical, then restore temporary faults before final validation.

## Prohibited test patterns

- **Tautologies:** an expectation copied from the production calculation, a declaration compared with itself, or a stub asserted to return its arranged value. Exercise the real behavior with fake dependencies instead of mocking the function under test.
- **Change detectors:** source scans for identifiers/imports/files, counts of wrappers/routes/exports, or assertions on private collaborator structure that fail only because implementation changed. A changed file or declaration is not evidence of a broken behavior.
- **Mock call trivia:** incidental call counts, order or argument shapes. When authorization denial, idempotency or provider isolation requires that an effect never occurs or occurs once, prove it at the port or stored-state boundary.
- **Appearance assertions:** dimensions, ratios, coordinates, computed layout, layout-specific classes, mounted-row counts or generic overflow measurements. Use manual visual evidence for appearance. A viewport may set context for a concrete interaction; viewport permutations alone do not justify duplicate tests.
- **Incidental copy assertions:** exact prose without an approved wording requirement, or repeating a selector's accessible name as a content assertion. Assert the meaningful state, reason code, navigation or retained data instead.
- **Structural or visual snapshots:** component-tree/markup/class snapshots, pixel comparisons or new visual-regression tooling. V1 has not adopted an automated visual-regression requirement; screenshots are review evidence.
- **False confidence:** duplicate behavior coverage solely for another fixture or incidental wording, sleeping instead of controlling time, reliance on test order, or fixtures built from real production data.
- **Test quotas:** test-count, assertion-count or coverage gates. Review behavioral evidence; do not manufacture tests to satisfy a count.

Never weaken assertions, add skips, hide scan paths, add waivers or relax checks to make an unexpected failure pass. A build does not substitute for tests.

## Shared module graph

A file that does not call `vi.mock` or `vi.doMock` shares one module graph per worker with the files that ran before it, so a test restores any module-level state, global or environment variable it changes. Watch mode sorts files when it starts, so restart `npm run test:watch` after you add a module mock. When a file passes alone but fails in the shuffled suite, rerun with the printed seed (`npx vitest run --sequence.seed=<seed>`) and fix the file that leaks.

## Choose the seam

| Seam                  | What it must establish                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Domain                | Rules, state transitions, calculations, reason codes and normalization matrices, against independently known results.                                        |
| Application and route | Policy and use-case orchestration with in-memory ports: allowed and denied requests, mutations, failure, replay and idempotency. It proves no database rule. |
| Adapter and database  | Provider mapping, query semantics, constraints, functions, migration replay, RLS and Organization/Group isolation, in a disposable local stack.              |
| Component             | Interaction, accessibility semantics, keyboard operation and states only the rendered component can establish.                                               |

Use roles, accessible names and labels to locate and operate controls. Keep focus and disabled-state assertions when that state is the interaction contract, such as first-invalid focus, restoring focus after a dialog closes or Save reflecting a semantic edit. Keep normalization permutations in domain tests and one representative component proof of the resulting control behavior.

Accessible names, stable error reasons, public responses, SQL constraints and approved import-security rules can be contracts. For a verifier, exercise accepted and rejected fixtures against the actual rule; parse configuration when its security meaning matters. Matching source or prose alone does not prove runtime enforcement. Never delete approved verifiers or reduce their scan coverage.

## Review and pruning

Classify individual suspect tests as `DELETE`, `REWRITE` or `KEEP`; a file can contain all three. Default to `DELETE`. A `KEEP` or `REWRITE` needs written evidence for every item in the behavioral bar.

A review disposition is not edit authorization. Before removing low-value assertions, map consequential contracts to named executable protection. Mixed files keep their meaningful coverage.

When cleanup is authorized, remove the fixtures, helpers, snapshots, imports and setup the deleted tests leave unused. A replacement holds only the setup, action and assertions its justified behavior needs. Do not change production behavior merely to satisfy a test. Report conflicting requirements or failed gates instead of adding a waiver.

## Completion

Report which behavior gained or retained protection and how the test detects a real failure. Report audit dispositions when reviewing suspect tests; passing counts alone are not acceptance evidence.
