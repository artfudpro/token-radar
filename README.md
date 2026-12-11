# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/artfudpro/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/artfudpro/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar v3 ranks every eligible pre-token protocol from the frozen DefiLlama snapshot
by **expected value = launch value × launch odds** — and shows its held-out proof before
the ranking.

- **Launch value**: a fitted size curve, `log(mcap) ~ 0.42 × log(TVL)`, Huber-robust over
  the snapshot's 88 priced token-bearing peers, plus a category offset shrunk with a
  12-peer prior. Slope below 1 means size is not worth a flat multiple of TVL, which is
  where the v2 peer-multiple model overpriced the largest protocols.
- **Launch odds**: a ridge logistic model of "records a token" over the 437 eligible
  snapshot protocols (log TVL, log age, log chains, clamped 7-day momentum, category
  token rate leave-one-out and heavily shrunk). It is a propensity proxy learned from
  who already launched, not a promise about who will.
- **Board value**: `implied_value_usd` is the odds-weighted expected value (the board
  must not rise by rank); `launch_value_usd` and `launch_odds` are separate fields on
  every row. All 40 watchlist protocols are covered, ranked by the same function.
- **Uncertainty**: a seeded 200-replicate bootstrap refitting both models gives every
  row a 10–90% rank range and a residual-quartile value band.
- **Costed farm plans**: budget cap, hours, scenario EV/hour at a stated 0.002% capture
  of expected value, and a hurdle verdict that can honestly say "monitor only"
  (8 rows clear, 57 are near, 132 are below in this snapshot).

Coverage funnel: 758 accounted → 416 already have a token → 342 pre-token → 145 wrapped /
bridge / CEX / versioned excluded → **197 ranked**, priced against 88 peers.

## Held-out proof (deterministic 5-fold, recomputed every run)

| Metric | v2 formula | v3 |
| --- | --- | --- |
| Value within 2× of actual mcap (88 peers) | 25.0% | **34.1%** |
| Mean \|log error\| | 1.74 | **1.53** |
| Median \|log error\| | 1.57 | **1.26** |
| Launch-odds AUC (437 protocols) | — (no odds model) | **0.708** |
| Launch-odds Brier | 0.248 (base-rate guess) | **0.214** |

Honest limits: roughly two thirds of held-out launches still land outside 2×, the odds
model's hyperparameters were picked on the same folds that report it, and momentum's
fitted weight is negative — kept as the snapshot says, not cosmetically flipped. That is
why every row carries a band and a rank range instead of point-estimate theatre.

The static dashboard leads with this evidence (metrics, funnel, top 5 by expected value
with odds/band/rank range), then the searchable/filterable/sortable board, a detail view
per protocol, the method, and the peer proof. It makes no network calls.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

This writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and
`out/dossier.json`. Open `out/dashboard/index.html` in a desktop browser to explore.
Runs are deterministic: two runs write byte-identical output.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
