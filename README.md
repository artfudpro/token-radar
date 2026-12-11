# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/artfudpro/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/artfudpro/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks every eligible pre-token protocol from the frozen DefiLlama snapshot
by implied launch value. The price comes from peers: the median
market-cap-to-TVL multiple of token-bearing protocols in the same category
(bridge/CEX/wrapper products excluded from the peer pool), with ratios
winsorized to [0.01, 2] and shrinkage in log space toward the global median,
then adjusted for capped 7-day momentum, operating maturity and chain
reach. Every row shows how many peers priced it and a peer-quartile value
band, so thin categories read as uncertain instead of precise. All 40
watchlist protocols are covered and ranked by the same function as every
other row.

The static dashboard shows the ranked board with search, category and chain
filters, watchlist toggle and sorting, a detail view with the thesis, model
factors, risks and a concrete farm plan (budget cap, weekly cadence, exit
rule) for every protocol, plus the peer protocols the multiples are learned
from. It makes no network calls.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

This writes `out/board.json`, `out/data.js`, `out/dashboard/`,
`out/screenshots/` and `out/dossier.json`. Open `out/dashboard/index.html`
in a desktop browser to explore the board.

## Model

`implied = TVL x category peer multiple (winsorized mcap/TVL, log-shrunk to global, cap 1.2x) x momentum x maturity x chain reach`

- Peer multiples come only from protocols in the snapshot that already record a token.
- Momentum is clamped so one week cannot dominate the ranking.
- Maturity is capped at four years; chain reach is a small log factor.
- Implied value is a ranking device, not a promise that a token will launch.
- Farm plans never promise an airdrop; each states a cap and an exit rule.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
