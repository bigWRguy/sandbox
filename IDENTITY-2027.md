# OfferWire reconciliation - 2027 class

Generated 2026-12-02T10:12:17.073Z. Baseline snapshot: 2026-12-02T09:36:32.175Z.

## Outcome

- Players in the class: **935** current; **17** class-2027 records were merged or retired; baseline 952.
- Identity states: **850 linked**, **13 with no handle found in the checked sources**, **72 in the review queue**.
- Missing-handle population at the start: **107** of 952. Diagnosis: **54 linked**, **16 duplicate/phantom**, **13 no handle found**, **24 review**.
- Offers in the database: **12815** (baseline 8842); **8567** are confirmed by a post, **4248** are unverified (4235 tracker-only, 13 post-evidence but not school-confirmed).
- Backtest: **66/69** handles recovered, **0 different handles accepted**; this measures agreement with the prior database, not ground truth.
- Source-list import completeness: **95.5%** (5825/6098). This is not independent because the lists were imported.
- Independent post-confirmed coverage of the same source union: **35.0%** (2133/6098); 273 listed offers across 59 players are not in the database at all.

## Identity states

| State | Players | Meaning |
| --- | ---: | --- |
| linked | 850 | verified X account with evidence on the player record |
| no handle found | 13 | checked Profile Recruiting/247, On3/Rivals and the corpus; no handle found (not an X-wide absence check) |
| review | 72 | explicit review queue; no silent gaps |
| not real/unique | 17 | class-2027 duplicate or phantom records merged into a canonical player and moved to `data/removed.json` |
| **total** | **952** | 935 current + 17 class-2027 records merged/retired = baseline 952 |

Class arithmetic terms: moved out 0, added 0, gone without a merge record 2 (all expected 0).

## Links and evidence

- Newly linked versus baseline: 54; existing links re-verified: 796.
- Numeric X ids stored: 826 of 850 linked players (97.2%).
- Evidence source: directory socialTag 589, athlete corpus 253, On3/Rivals 8, legacy-only 0.
- Evidence field check: 0 accepted source entries missing `status`/`checkedAt`, 0 linked players without any evidence, 0 linked players without an X source.
- Accepted evidence is on each player record; the append-only decision log is `data/identity-audit.ndjson`.

### Review queue reasons

- needs a second independent signal: 20
- x bio class year conflict: 14
- x profile not found or not reachable: 13
- x bio position conflict: 9
- ncaa id conflict: 4
- older post bio class conflict: 3
- reverted false merge; identity unresolved: 3
- existing handle conflicts with the resolved handle: 3
- x profile name does not match: 2
- no recruiting profile in the checked sources: 1

Candidate handles rejected outright are recorded inside these rows; the visible rejection reasons are X name mismatch, NCAA ID conflict, and handle already assigned to another player. Nothing was auto-linked on a name alone.

## Duplicates and phantoms

- Class-2027 records merged or retired by this work: **17**; across all classes the merge count is 25. Three false merges were reverted and placed on identity hold; the remaining merges are same-person name variants or same-handle records and were spot-checked by name.
- Removed records are in `data/removed.json`; nothing was hard-deleted. Block-list entries: 302.

## Offers

- Net change: +3973 offers.
- Post-confirmed: 8567; unverified: 4248 (4235 tracker-only, 13 with post evidence but no school confirmation).
- Final offers carrying tracker evidence: 3855 Profile Recruiting, 124 On3/Rivals; imported by this work: 3855 Profile Recruiting and 124 On3/Rivals.
- `data/removed.json` contains 46 tracker-only offers removed because the athlete's own posts named another school.
- The 95.5% source-list figure is import completeness, not accuracy; the independent cross-check is the 33.8% post-confirmed coverage and the source-vs-source agreement below.

## Backtest (labeled sample)

Handles were blanked on a sample of already-linked players, then the resolver was run without the answer.

| Bucket | Sample | Recovered | Wrong | Review |
| --- | ---: | ---: | ---: | ---: |
| directory | 30 | 28 | 0 | 2 |
| corpus | 30 | 30 | 0 | 0 |
| no_source | 9 | 8 | 0 | 1 |

No different handle was accepted in 69 labeled cases (one-sided 95% upper bound on the error rate about 4.2%). This measures agreement with the prior database, not ground truth; the lower no-source bucket is expected because blanking the handle removes the only evidence for those records.

## Offer validation

- On3/Rivals list vs offers with **no On3 evidence**: 1070/1207 matched (88.6%), 137 listed only by On3, 434 only in our non-On3 evidence.
- Profile Recruiting list vs offers with **no Profile Recruiting evidence**: 2183/5989 matched (36.5%), 3806 listed only by Profile Recruiting, 220 only in our non-Profile evidence.
- The two sources disagree substantially; neither is ground truth. They are useful as cross-checks, not as copies and not as proof that either list is right. Every disagreement is in `data/offer-validation.json`.

## Residual with reasons

- 72 identity records remain in review with the reasons above. Their existing handles and offers stay in the database, but they are not counted as verified links in this reconciliation and are queued for a human decision.
- 59 players have 273 offers in the source union that could not be safely attributed (ambiguous namesake rows, conflicting position/state, or no safe player match).
- 24 linked players have no numeric X id because the public profile APIs did not return one; their cached profile evidence and URLs are retained.
- 4235 offers are tracker-only and unverified; they are labeled as such and must not be read as confirmed.
- 13 records have no handle found in 247/On3/corpus. This is not proof that no X account exists; it is the agreed-source check.
- Non-FBS offers in directory lists are deliberately excluded; OfferWire tracks FBS offers.

## Rerun

```
node scripts/identity.mjs --on3 --fetch --write
node scripts/fetch-identity-timelines.mjs --write
node scripts/backfill-offers.mjs --write
node scripts/backfill-on3-offers.mjs --write
npm run recheck
npm run recheck
```

The identity run is cache-backed and rerunnable for the next class with `--class 20xx`.
