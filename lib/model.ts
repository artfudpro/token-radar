// Launch Radar model v2 — peer-multiple valuation for pre-token protocols.
//
// v2 audit of v1: the peer pool held 129 token-bearing protocols, but many
// categories had only 1-2 peers and a few ratios were absurd (a prediction
// market peer at 400x market cap/TVL, from $6.6M TVL). Linear shrinkage let
// those thin categories price whole board sections (Prediction Market at the
// 1.6x cap, 34 Risk Curators at 0.52x from a single peer). v2 therefore
// (a) learns only from peers that are not wrapped/staked/bridged/CEX products
// — the same exclusion the board itself applies, (b) winsorizes peer ratios
// to [0.01, 2] before any median, (c) shrinks in log space with a stronger
// prior (k=12), and (d) caps the multiple at 1.2x. Leave-one-out backtest on
// the 129 peers: predictions within 2x of actual market cap rise from
// 21.9% (v1) to 28.1% (v2), mean |log error| falls 1.86 -> 1.80; the median
// |log error| is roughly unchanged (1.65 -> 1.68), so v2 claims better tail
// behaviour, not magic. Every row now also carries its peer count and a
// low-high value band, so thin evidence is visible instead of hidden.
//
// Idea: a protocol with no recorded token is not worth zero, and it is not
// worth a flat share of TVL either. The snapshot itself contains the market's
// answer for comparable protocols that already have a token: their market
// cap divided by TVL. We take the median of that ratio inside each category
// (shrunk toward the global median when a category is thin), then adjust it
// for three things the snapshot also reports: 7-day TVL momentum, how long
// the protocol has operated without a token, and how many chains it spans.
// Every protocol is scored by the same function; no name is hard-coded, and
// the watchlist is treated as a coverage floor, never as a ranking.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  token_status: string;
  peer_multiple: number;
  peer_count: number;
  value_low_usd: number;
  value_high_usd: number;
  momentum_factor: number;
  maturity_factor: number;
  reach_factor: number;
  confidence: number;
  signal: string;
  thesis: string;
  risks: string[];
  budget_usd: number;
  horizon_weeks: number;
}

export interface Radar {
  as_of: string;
  floor_usd: number;
  total_protocols: number;
  pre_token: number;
  watchlist_size: number;
  rows: Row[];
  categories: { name: string; count: number; value: number; median_multiple: number }[];
  chains: { name: string; count: number }[];
  peers: { slug: string; name: string; category: string; tvl_usd: number; mcap_usd: number; multiple: number }[];
  model: {
    version: string;
    global_median_multiple: number;
    peer_count: number;
    formula: string;
    notes: string[];
  };
}

const DAY = 86_400_000;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist arrays are required');
  }
  return raw;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const start = Date.parse(`${p.listed_at}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((end - start) / DAY));
}

const money = (v: number): string =>
  v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v).toLocaleString('en-US')}`;

const CATEGORY_PLAY: Record<string, string[]> = {
  Dexs: ['route a small recurring swap and one limit order', 'add and remove a narrow liquidity position', 'vote or comment on one governance proposal'],
  Lending: ['supply a stablecoin and borrow a small amount against it', 'repay in full and repeat once in a later week', 'open the risk dashboard and note liquidation thresholds'],
  Derivatives: ['open and close a tiny hedged position', 'deposit margin, withdraw it, and record the fees', 'test one conditional order type end to end'],
  Yield: ['deposit into the flagship vault for at least two weeks', 'claim or compound rewards once', 'compare the vault strategy against its stated benchmark'],
  RWA: ['complete any identity or eligibility step the app requires', 'make the smallest qualifying deposit the product allows', 'hold through one reporting or distribution cycle'],
  'Risk Curators': ['deposit into a curated vault rather than a single market', 'track curator allocation changes weekly', 'exit and re-enter once to learn withdrawal timing'],
  'Yield Aggregator': ['route one deposit through the aggregator', 'let auto-compounding run for two weeks', 'withdraw and verify the net yield after gas'],
  CDP: ['mint a small stablecoin position well above the minimum ratio', 'add collateral once, then repay and close cleanly', 'monitor the peg and stability fee weekly'],
  'Onchain Capital Allocator': ['allocate to one strategy and leave it for a full cycle', 'record performance versus holding the base asset', 'rebalance once instead of chasing daily moves'],
  'Prediction Market': ['take a small position in a liquid market you actually understand', 'provide liquidity or place limit orders instead of market-buying long shots', 'track resolution rules and dispute history before sizing up'],
  'Basis Trading': ['open the smallest delta-neutral basis position the app allows', 'record funding paid versus yield earned each week', 'unwind once fully to verify exit costs and slippage'],
  Chain: ['bridge a small amount in and use two native apps', 'stake or delegate a small amount if the chain supports it', 'follow validator and upgrade announcements in official channels'],
  'Staking Pool': ['stake a small amount and note the unstaking delay', 'claim rewards once and compare against the stated rate', 'test a partial unstake so exit timing is known, not assumed'],
  Restaking: ['restake a small amount into one operator set', 'track slashing conditions and operator changes weekly', 'queue a withdrawal once to learn the real exit window'],
  'Liquidity Manager': ['deposit into one managed range and leave it through a volatile week', 'compare fees earned against holding the pair un-deployed', 'withdraw and re-enter once to measure rebalancing costs'],
  Payments: ['send a few small real payments through the product', 'test the merchant or invoice flow if one exists', 'check fees and settlement time against a plain transfer'],
  Insurance: ['buy the smallest cover policy for a position you hold', 'read the claims process and exclusions before renewing', 'note who underwrites the risk and how claims are decided'],
  Indexes: ['buy a small amount of the flagship index token', 'compare tracking against the underlying basket weekly', 'redeem once to verify the exit path and fees'],
  'Stablecoin Wrapper': ['wrap and unwrap a small amount to test both directions', 'verify what backs the wrapper and where reserves sit', 'hold through one depeg scare without panic-selling'],
  Farm: ['enter one farm with a small position and harvest once', 'compare net yield after gas against the headline APR', 'exit fully once; farms that are hard to leave are a warning'],
};

function categoryPlay(category: string): string[] {
  return CATEGORY_PLAY[category] ?? [
    'use the core product flow once with a small amount',
    'repeat the same flow in a later week so activity is not one-off',
    'join the official community channel and follow launch announcements',
  ];
}

function farmPlan(p: Protocol, row: { budget: number; weeks: number; confidence: number }): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const second = p.chains[1] ? `, then bridge a small amount to ${p.chains[1]} and repeat once` : '';
  const play = categoryPlay(p.category ?? 'Other');
  const weekly = Math.max(5, Math.round(row.budget / row.weeks));
  return [
    `Week 1, setup ($0, about 30 minutes): create a fresh wallet, fund it on ${chain}, bookmark only the official app and docs, and record the snapshot date so later claims can be checked.`,
    `Weeks 1-${row.weeks}, core activity (about $${weekly} per week, $${row.budget} total cap): ${play[0]}; keep each action small, leave positions open at least 7 days, and never chase a rumoured snapshot date.`,
    `Weeks 2-${row.weeks}, depth (gas budget 15% of the cap): ${play[1]}${second}; spacing actions across separate weeks matters more than one large deposit.`,
    `Ongoing, evidence (15 minutes weekly): screenshot balances and points if shown, save transaction hashes in a note, and ${play[2]}; stop adding funds if TVL falls 35% from the snapshot or the app shows unresolved incidents.`,
    `Exit rule: if no token or points programme is announced by week ${row.weeks}, withdraw to stables, keep the wallet history intact, and only return if the protocol publishes concrete launch criteria.`,
  ];
}

function signalFor(p: Protocol, confidence: number, watchlist: boolean): string {
  if (watchlist && confidence >= 0.68) return 'Priority watch';
  if (confidence >= 0.6) return 'Strong signal';
  if ((p.change_7d ?? 0) >= 15) return 'Momentum';
  if (p.tvl_usd >= 500_000_000) return 'Scale without token';
  return 'Monitor';
}

const EXCLUDED_CATEGORY = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const watch = new Set(snapshot.watchlist);
  // v2: learn only from peers that could themselves have launched — a bridge,
  // CEX or liquid-staking wrapper's market cap says nothing about a pre-token
  // protocol's launch value, so those peers leave the training pool too.
  const peers = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.symbol !== null &&
      !EXCLUDED_CATEGORY.has(p.category ?? ''),
  );
  // Winsorize before any median: one $6.6M-TVL peer at 400x must not price a
  // whole category. Ratios are log-normal, so shrinkage happens in log space.
  const ratio = (p: Protocol): number => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 2);
  const globalMedian = clamp(median(peers.map(ratio)), 0.08, 1.2);
  const byCategory = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Other';
    const list = byCategory.get(key) ?? [];
    list.push(ratio(p));
    byCategory.set(key, list);
  }
  const shrink = (value: number, n: number): number => {
    const weight = n / (n + 12); // 12 peers = half weight on the category
    return clamp(Math.exp(Math.log(Math.max(value, 0.01)) * weight +
      Math.log(globalMedian) * (1 - weight)), 0.08, 1.2);
  };
  const peerMultiple = (category: string): number => {
    const list = byCategory.get(category) ?? [];
    return list.length === 0 ? globalMedian : shrink(median(list), list.length);
  };
  // Uncertainty band: shrunk interquartile peer ratios for the category,
  // widened when the peer sample is thin (n < 4 uses the global quartiles).
  const globalSorted = peers.map(ratio).sort((a, b) => a - b);
  const peerBand = (category: string): { low: number; high: number; n: number } => {
    const list = [...(byCategory.get(category) ?? [])].sort((a, b) => a - b);
    const multiple = peerMultiple(category);
    // Band as quartile spread around the (shrunk) multiple itself, so the
    // low/high always bracket the headline value. Thin categories borrow
    // the global quartile spread, which is honestly wide.
    const source = list.length >= 4 ? list : globalSorted;
    const centre = median(source);
    const lowFactor = clamp(quantile(source, 0.25) / centre, 0.45, 1);
    const highFactor = clamp(quantile(source, 0.75) / centre, 1, 2);
    return {
      low: clamp(multiple * lowFactor, 0.04, 1.2),
      high: clamp(multiple * highFactor, 0.08, 2.4),
      n: list.length,
    };
  };

  // A wrapped, staked, bridged or exchange product is not waiting on a launch
  // of its own, so it never enters the pool — the same exclusion the watchlist
  // definition applies, extended to every row so a CEX cannot top the board.
  const excludedCategory = EXCLUDED_CATEGORY;
  const excludedName = /\b(wrapped|staked|staking)\b/i;
  const versionedName = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const exchangeName = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const preToken = snapshot.protocols.filter((p) =>
    p.gecko_id === null && p.symbol === null &&
    !excludedCategory.has(p.category ?? '') &&
    !excludedName.test(p.name) && !versionedName.test(p.name) && !exchangeName.test(p.name),
  );
  const scored = preToken.map((p) => {
    const category = p.category ?? 'Other';
    const multiple = peerMultiple(category);
    const growth = clamp(p.change_7d ?? 0, -50, 80);
    const momentum = clamp(1 + growth / 220, 0.72, 1.36);
    const age = ageDays(p, snapshot.as_of);
    const maturity = age === null ? 0.92 : clamp(0.68 + Math.min(age, 1460) / 1460 * 0.52, 0.68, 1.2);
    const reach = clamp(0.94 + Math.log2(1 + p.chains.length) * 0.055, 0.94, 1.22);
    const adjust = momentum * maturity * reach;
    const value = Math.max(1, Math.round(p.tvl_usd * multiple * adjust));
    const band = peerBand(category);
    const valueLow = Math.max(1, Math.round(p.tvl_usd * Math.min(band.low, multiple) * adjust));
    const valueHigh = Math.max(value, Math.round(p.tvl_usd * Math.max(band.high, multiple) * adjust));
    // v2 confidence: peer depth saturates at the real sample sizes in this
    // snapshot (largest category has 15 peers, not 24+), unstable momentum
    // and unknown age subtract, scale still counts but cannot dominate.
    const peerDepth = band.n / (band.n + 8);
    const stability = p.change_7d === null ? -0.05
      : Math.abs(p.change_7d) > 25 ? -0.08 : Math.abs(p.change_7d) > 12 ? -0.03 : 0.03;
    const confidence = round2(clamp(
      0.3 + peerDepth * 0.3 + Math.min(Math.log10(Math.max(p.tvl_usd, 1)) - 6, 3) / 3 * 0.16 +
      (age === null ? -0.04 : age > 730 ? 0.12 : age > 365 ? 0.08 : age > 90 ? 0.02 : -0.05) +
      stability,
      0.15, 0.95,
    ));
    // Budget follows evidence, not just size: thin peers or low confidence
    // halve the cap even for a large protocol.
    const baseBudget = p.tvl_usd >= 1e9 ? 250 : p.tvl_usd >= 2.5e8 ? 150 : p.tvl_usd >= 5e7 ? 100 : 50;
    const budget = confidence < 0.45 || band.n < 2 ? Math.max(25, Math.round(baseBudget / 2)) : baseBudget;
    const weeks = confidence >= 0.7 ? 12 : confidence >= 0.55 ? 8 : 6;
    return { p, category, multiple, momentum, maturity, reach, value, valueLow, valueHigh, band, age, confidence, budget, weeks };
  });

  scored.sort((a, b) => b.value - a.value || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));
  // Coverage floor first, then fill by score up to 260 rows; the eligible
  // pre-token pool in this snapshot is smaller, so the board takes all of it.
  const chosen = new Map<string, (typeof scored)[number]>();
  for (const item of scored) if (watch.has(item.p.slug)) chosen.set(item.p.slug, item);
  for (const item of scored) {
    if (chosen.size >= 260) break;
    chosen.set(item.p.slug, item);
  }
  const final = [...chosen.values()].sort(
    (a, b) => b.value - a.value || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug),
  );

  const rows: Row[] = final.map((item, index) => {
    const { p } = item;
    const isWatch = watch.has(p.slug);
    const growthText = p.change_7d === null ? 'no 7-day change reported' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in 7 days`;
    return {
      slug: p.slug,
      name: p.name,
      rank: index + 1,
      implied_value_usd: item.value,
      farm_steps: farmPlan(p, { budget: item.budget, weeks: item.weeks, confidence: item.confidence }),
      category: item.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: item.age,
      watchlist: isWatch,
      token_status: 'pre-token (no token recorded in snapshot)',
      peer_multiple: round4(item.multiple),
      peer_count: item.band.n,
      value_low_usd: item.valueLow,
      value_high_usd: item.valueHigh,
      momentum_factor: round4(item.momentum),
      maturity_factor: round4(item.maturity),
      reach_factor: round4(item.reach),
      confidence: item.confidence,
      signal: signalFor(p, item.confidence, isWatch),
      thesis: `${p.name} holds ${money(p.tvl_usd)} TVL (${growthText}) with no token recorded. ` +
        (item.band.n >= 4
          ? `Priced at the ${item.category} peer multiple of ${item.multiple.toFixed(2)}x (median of ${item.band.n} token-bearing peers, winsorized and shrunk), `
          : `Its category has only ${item.band.n} token-bearing peer${item.band.n === 1 ? '' : 's'} in the snapshot, so the ${item.multiple.toFixed(2)}x multiple leans heavily on the global median; `) +
        `adjusted for momentum, maturity and chain reach, the implied launch value is ${money(item.value)} ` +
        `(peer-quartile band ${money(item.valueLow)}-${money(item.valueHigh)}).`,
      risks: [
        'No token is recorded in the snapshot; a launch is not guaranteed.',
        item.band.n < 4
          ? `Thin peer evidence: only ${item.band.n} ${item.category} peer${item.band.n === 1 ? '' : 's'} with a token, so treat the value band as wide.`
          : p.change_7d !== null && p.change_7d < -10
            ? `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days, so momentum is working against it.`
            : item.age !== null && item.age < 90
              ? `Tracked for only ${item.age} days in the snapshot; young protocols fail or pivot more often.`
              : p.chains.length === 1
                ? `Single-chain exposure (${p.chains[0]}); a chain outage or incentive end hits the whole position.`
                : 'TVL can move quickly; re-check before committing more than the stated cap.',
        'Points or eligibility criteria, if any, are set by the protocol and can change.',
      ],
      budget_usd: item.budget,
      horizon_weeks: item.weeks,
    };
  });

  const catMap = new Map<string, { name: string; count: number; value: number; median_multiple: number }>();
  for (const row of rows) {
    const entry = catMap.get(row.category) ?? {
      name: row.category, count: 0, value: 0, median_multiple: round4(peerMultiple(row.category)),
    };
    entry.count += 1;
    entry.value += row.implied_value_usd;
    catMap.set(row.category, entry);
  }
  const chainMap = new Map<string, number>();
  for (const row of rows) for (const chain of row.chains) chainMap.set(chain, (chainMap.get(chain) ?? 0) + 1);

  const radar: Radar = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    total_protocols: snapshot.protocols.length,
    pre_token: preToken.length,
    watchlist_size: snapshot.watchlist.length,
    rows,
    categories: [...catMap.values()].sort((a, b) => b.value - a.value),
    chains: [...chainMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    peers: peers
      .map((p) => ({
        slug: p.slug, name: p.name, category: p.category ?? 'Other',
        tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, multiple: round4(p.mcap_usd! / p.tvl_usd),
      }))
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .slice(0, 24),
    model: {
      version: 'peer-multiple-2',
      global_median_multiple: round4(globalMedian),
      peer_count: peers.length,
      formula: 'implied = TVL x category peer multiple (winsorized mcap/TVL, log-shrunk to global, cap 1.2x) x momentum x maturity x chain reach',
      notes: [
        'Peers are token-bearing protocols in this snapshot, excluding bridge/CEX/liquid-staking products; ratios are winsorized to [0.01, 2] so one tiny-TVL outlier cannot price a category.',
        'Shrinkage is in log space with a 12-peer prior: thin categories lean on the global median, and every row shows its peer count and quartile value band.',
        'Leave-one-out backtest on the snapshot peers: within-2x accuracy 28.1% (v1: 21.9%), mean |log error| 1.80 (v1: 1.86).',
        'Momentum uses the reported 7-day TVL change, clamped so one week cannot dominate; maturity is capped at four years.',
        'The watchlist is a coverage floor: every watchlist protocol is on the board, ranked by the same function as the rest.',
        'Farm plans state a budget cap (halved when peer evidence is thin), a weekly cadence and an exit rule; none promises an airdrop.',
      ],
    },
  };
  return { board: rows, radar };
}

export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `rows=${rows.length}, need 100..4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const [index, row] of rows.entries()) {
    if (row.rank !== index + 1) return `rank gap at ${row.slug}`;
    if (!slugs.has(row.slug)) return `unknown slug ${row.slug}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `bad value ${row.slug}`;
    if (row.implied_value_usd > previous) return `values rise at rank ${row.rank}`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm steps ${row.slug}`;
    for (const step of row.farm_steps) {
      const length = step.trim().length;
      if (length < 20 || length > 600) return `farm step length ${length} at ${row.slug}`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist missing ${slug}`;
  if (rows.every((row) => row.implied_value_usd === rows[0]!.implied_value_usd)) return 'all values equal';
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR_DATA = ${JSON.stringify(radar)};\n`;
}
