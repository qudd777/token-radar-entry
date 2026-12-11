# Token Radar — pre-token protocols ranked by peer-calibrated implied value

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/qudd777/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/qudd777/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01)

An entry for the [make.fun token launch radar bounty](https://make.fun/bounty/token-radar-01)
(`token-radar-01`), built by @qudd777.

The radar ranks protocols that record no token yet by what a token could be worth if their
record stayed as it is, and gives every row a concrete, costed farm plan. It covers all 40
watchlist protocols (TVL at or above $50M, no token on record) plus every other rankable
pre-token protocol below that floor — 226 rows in the sealed snapshot. Protocols whose token
already trades are never ranked; they are shown apart, and their market caps calibrate the model.

## The model (`peer-radar-2`, in `lib/model.ts`)

```
implied = round( tvl_usd × peer_multiple × growth × maturity × breadth )
```

- **Peer multiple** — median market-cap/TVL of live-token protocols in the same category
  (TVL ≥ $20M), shrunk toward the global live-token median by sample size
  (`w = n/(n+6)` in log space) and clamped to ×0.03–×0.45. A category with no live peers
  uses the global median. In this snapshot: 66 peers, global median ×0.169.
- **Growth** — `exp(0.30 · tanh(change_7d / 20))`: seven-day TVL momentum, damped so one
  violent week cannot outrank a year of record.
- **Maturity** — `0.72 + 0.28 · (1 − e^(−age_days/540))`: how long the protocol has run with
  no token on record, saturating; unknown age counts as 365 days.
- **Breadth** — `1 + 0.03 · log2(1 + chain count)`, capped at ×1.12.
- **Evidence score** (0–100) reports how much of the record the model could see; tiers are
  rank bands (S = top 10, A = 11–40, B = 41–110, C = the rest).

No protocol name is special-cased: one function scores every row, and the dashboard
recomputes each row from these inputs and checks it against `board.json`.

## Farm plans

Every row carries seven steps derived from its category, chains, TVL, age and momentum:
the two qualifying actions for its category, farming on the cheapest chain it already runs
on (gas budgeted per chain), capital scaled by TVL tier, a weekly cadence over a hold
window set by age and momentum, points/eligibility checks, an exit trigger, and a total
budget. Each step states its cost and time.

## Run it

Node 22.18+, standard library only, nothing to install:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

This writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and
`out/dossier.json`. Open `out/dashboard/index.html` in a browser — it renders offline from
`data.js`: search, category/chain/tier filters, watchlist-only toggle, sortable columns, a
per-protocol detail view with the factor breakdown and farm plan, and an "Already trades"
tab for the live-token peer set. In the grader's container the program reads
`/input/snapshot.json` and writes `/output` with no arguments.

## Layout

- `main.ts` — entrypoint: snapshot in, board + dashboard data + dossier out
- `lib/model.ts` — peer calibration, scoring, farm-plan generation, board validation
- `dashboard/` — `index.html`, `app.css`, `app.js` (no network, under 64 KB of source)
- `screenshots/` — board, detail and filtered views of the real dashboard
- `vendor/makefun-board.ts` — make.fun's dossier library, as supplied in the kit

Implied values are this entry's own model claim, never a launch prediction. A protocol
"records no token" in the snapshot; that is the index's record, not proof none exists.
Farming risks real capital — verify contracts and eligibility rules with each protocol
before depositing, and never pay a fee to claim.

## License

MIT — see [LICENSE](LICENSE).
