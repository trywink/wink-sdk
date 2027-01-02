## What changes

<!-- What does this do, and why? One change per pull request. Link the issue if there is one: Fixes #123 -->

## How to check it

<!-- Name each affected case ID and consumer. Include a reproduction that failed before the
change, the passing result, and the reviewed build and trace digests. Reviewers retain the originals
privately. Describe intentional visual changes and reference approval separately. -->

## SDK parity

<!-- Follow https://github.com/trywink/wink-sdk/blob/main/CONTRIBUTING.md#sdk-parity
Use synthetic data and sanitised summaries only. Keep raw evidence private.
Leave missing checks open and explain what is pending. -->

- Base commit and planned source digest
- Cases × targets, passing count and missing or failed case/target pairs
- Development and distribution package digests, host lifecycle and release exclusion results
- CI run and runtime results for this digest

### New frontend

<!-- Repeat for each new frontend. Link the full case matrix or include a sanitised summary by target. -->

- Registered roots, target IDs, runner and regression test
- Functional results for all controls and flows, including receiver observations
- iOS comparison results for ordered actions, effects, layout and 1×/2× text and icon detail
- Approved iOS and target reference IDs, matched states, visual differences and independent decision
- Native UI, process and package inspection results for each non-web target

## Checklist

- [ ] Every planned case passed on the new and existing targets.
- [ ] CI verified functional traces and visual comparisons for the reviewed candidate.
- [ ] `swift test` passes, if I changed the Swift package.
- [ ] `npm test` passes in `web/`, if I changed the web packages.
- [ ] I added or updated a test, if behaviour changes.
- [ ] There are no keys, personal data or private information in this pull request.

## Code from others

<!-- List any part you did not write, with its source and license. Write "None" if it is all yours. -->

## Contributor agreement (required except for the licensor)

- [ ] I have read the [Wink contributor agreement, version 1](https://github.com/trywink/wink-sdk/blob/main/CLA.md), and I agree to it for this contribution. I wrote it, or I have the right to submit it, and I have my employer's permission if I need it.
