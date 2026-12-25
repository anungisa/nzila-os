# Screen-reader session (UX-03)

Status: **not yet performed.** No person has completed these journeys with a screen reader. The automated checks named below cannot
replace that, and no conformance level is claimed anywhere in the product.

## What the automated checks already cover

| Check | Where | What it cannot tell |
|---|---|---|
| axe rules on every reachable page, in English and French, on desktop and mobile | `apps/union-eyes/e2e/accessibility/accessibility-pages.spec.ts` | whether the announced words make sense in order |
| Key journeys by keyboard, with dialogs, focus return and live messages | `apps/union-eyes/e2e/accessibility/accessibility-journeys.spec.ts` | whether a listener understands where they are |
| Names of controls, headings and contrast in the source | `apps/union-eyes/scripts/runtime/screen-rules-census.ts` | how a given screen reader and browser pair behaves |

## Who

One person who uses a screen reader daily, or an accessibility specialist. Not the author of the screens. One session in English and one in
French; the French one needs a French voice.

## Set-up

- A synthetic organization only. Never a real union's data.
- NVDA with Firefox or Chrome on Windows, and VoiceOver with Safari on iOS. Write down every version.
- The monitor off or covered, so that nothing is found by sight.

## Journeys

| # | Person | Start | Done when |
|---|---|---|---|
| 1 | anyone | Sign-in page | signed in, after one wrong password whose message was heard |
| 2 | member | New case | a case is filed with one file attached, and its number was heard |
| 3 | member | Case list | the new case is found and its status and next step are heard |
| 4 | steward | Workbench | an assigned case is opened and a note is added |
| 5 | steward | Case | the next deadline and the procedure step it comes from are heard |
| 6 | branch officer | Office succession | the current holder and the end of the term are heard |
| 7 | administrator | Members | a member is found with the filter, and the number of results was heard |
| 8 | administrator | Invitations | an invitation is sent and then withdrawn |
| 9 | member | Health and safety report | a report is submitted after one missing field was heard and corrected |
| 10 | anyone | Any page | the language is changed and the page title is heard in the new language |

## What to record

For each journey: completed alone, completed with difficulty, or not completed; the exact place of every difficulty; the words heard and the
words expected. Then the date, the name of the reviewer, the versions, and the commit the application was built from.

A difficulty that stops a journey is a defect of the same weight as a failed test. The report belongs with the private evidence of the
programme, because it names a person.
