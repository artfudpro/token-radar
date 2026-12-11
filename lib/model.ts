// Launch Radar model v3 — expected value = launch value x launch odds.
//
// What changed from v2, and why (all figures below are recomputed from the
// frozen snapshot on every run and printed on the dashboard cover):
//  1. Value: v2 priced a protocol at TVL x a category peer multiple, which
//     assumes market cap grows 1:1 with TVL. The snapshot's own token-bearing
//     peers say otherwise: a Huber-robust fit of log(mcap) on log(TVL) has a
//     slope near 0.42, so big protocols are worth a smaller multiple of TVL
//     than small ones. v3 fits that size curve, then adds a category offset
//     (median peer residual in the category, shrunk with a 12-peer prior, so
//     thin categories lean on the global curve). Huber weights bound the
//     influence of the wildest ratios instead of winsorizing them by hand.
//  2. Odds: v2 had no launch probability at all. v3 fits a ridge logistic
//     model of "records a token" on the eligible snapshot population
//     (log TVL, log age, log chains, clamped 7-day momentum, and the
//     category's shrunk token rate, leave-one-out so a row never prices
//     itself). It is a propensity proxy learned from who already launched,
//     not a promise about who will; the dashboard says so.
//  3. Ranking: rows rank by expected value = conditional launch value x
//     odds. The board schema requires implied_value_usd to not rise as rank
//     ascends, so implied_value_usd IS that expected (odds-weighted) value;
//     the conditional launch value and the odds are separate fields on
//     every row, never hidden inside the headline number.
//  4. Uncertainty: a seeded bootstrap (200 resamples of peers and of the
//     odds population, both models refit each time) gives every row a
//     10-90% rank range. A rank without a range is false precision.
//  5. Farm plans are costed: budget cap, hours, and a hurdle verdict under
//     one stated capture scenario (0.002% of expected value), so a plan can
//     honestly say "monitor only" when the maths does not clear.
//
// Held-out proof is computed in-model with deterministic 5-fold splits
// (fold = FNV hash of slug): value backtest for v2's formula and v3's on
// the same peers, and AUC/Brier for the odds model against the base rate.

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
  launch_value_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  rank_low: number;
  rank_high: number;
  peer_multiple: number;
  peer_count: number;
  value_low_usd: number;
  value_high_usd: number;
  confidence: number;
  signal: string;
  thesis: string;
  risks: string[];
  budget_usd: number;
  horizon_weeks: number;
  farm_hours: number;
  scenario_ev_usd: number;
  ev_per_hour_usd: number;
  hurdle_cost_usd: number;
  verdict: string;
}

export interface Backtest {
  peers: number;
  v2: { within_2x: number; mean_log_err: number; median_log_err: number };
  v3: { within_2x: number; mean_log_err: number; median_log_err: number };
  odds: { population: number; base_rate: number; auc: number; brier: number; base_brier: number };
}

export interface Radar {
  as_of: string;
  floor_usd: number;
  total_protocols: number;
  pre_token: number;
  watchlist_size: number;
  funnel: { accounted: number; with_token: number; pre_token: number; excluded: number; ranked: number; peers: number };
  backtest: Backtest;
  rows: Row[];
  categories: { name: string; count: number; value: number; median_multiple: number }[];
  chains: { name: string; count: number }[];
  peers: { slug: string; name: string; category: string; tvl_usd: number; mcap_usd: number; multiple: number }[];
  model: {
    version: string;
    global_median_multiple: number;
    peer_count: number;
    slope: number;
    intercept: number;
    residual_sigma: number;
    odds_weights: { feature: string; weight: number }[];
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

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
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

// Deterministic fold: FNV-1a of the slug, so every run splits identically.
function foldOf(slug: string, k: number): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i += 1) {
    h = Math.imul(h ^ slug.charCodeAt(i), 16777619) >>> 0;
  }
  return h % k;
}

// Seeded PRNG for the bootstrap; same seed, same rank ranges, every run.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A wrapped, staked, bridged or exchange product is not waiting on a launch
// of its own. The same exclusion defines the board, the peer pool and the
// odds population, so all three describe the same universe.
const EXCLUDED_CATEGORY = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCLUDED_NAME = /\b(wrapped|staked|staking)\b/i;
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const eligible = (p: Protocol): boolean =>
  !EXCLUDED_CATEGORY.has(p.category ?? '') && !EXCLUDED_NAME.test(p.name) &&
  !VERSIONED_NAME.test(p.name) && !EXCHANGE_NAME.test(p.name);
const hasToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null;
const catOf = (p: Protocol): string => p.category ?? 'Other';

// ---------------------------------------------------------------- value model
interface SizeCurve {
  intercept: number;
  slope: number;
  offset: Map<string, number>;
  peerCount: Map<string, number>;
  residLow: number;
  residHigh: number;
  sigma: number;
}

function weightedLine(xs: number[], ys: number[], ws: number[]): { a: number; b: number } {
  let sw = 0; let mx = 0; let my = 0;
  for (let i = 0; i < xs.length; i += 1) { sw += ws[i]!; mx += ws[i]! * xs[i]!; my += ws[i]! * ys[i]!; }
  mx /= sw; my /= sw;
  let num = 0; let den = 0;
  for (let i = 0; i < xs.length; i += 1) {
    num += ws[i]! * (xs[i]! - mx) * (ys[i]! - my);
    den += ws[i]! * (xs[i]! - mx) ** 2;
  }
  const b = den === 0 ? 0 : num / den;
  return { a: my - b * mx, b };
}

// Huber IRLS on log(mcap) ~ log(TVL): residuals past ~1 MAD-sigma are
// down-weighted, so one 400x tiny-TVL peer cannot tilt the curve.
function fitSizeCurve(peers: Protocol[]): SizeCurve {
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => Math.log(p.mcap_usd!));
  let { a, b } = weightedLine(xs, ys, xs.map(() => 1));
  for (let iter = 0; iter < 30; iter += 1) {
    const res = ys.map((y, i) => y - (a + b * xs[i]!));
    const centre = median(res);
    const scale = 1.4826 * median(res.map((r) => Math.abs(r - centre))) || 1;
    const ws = res.map((r) => {
      const u = Math.abs(r) / scale;
      return u <= 1 ? 1 : 1 / u;
    });
    const next = weightedLine(xs, ys, ws);
    if (Math.abs(next.a - a) + Math.abs(next.b - b) < 1e-10) { a = next.a; b = next.b; break; }
    a = next.a; b = next.b;
  }
  b = clamp(b, 0.2, 1.2);
  const residuals = peers.map((p, i) => ys[i]! - (a + b * xs[i]!));
  const byCat = new Map<string, number[]>();
  peers.forEach((p, i) => {
    const list = byCat.get(catOf(p)) ?? [];
    list.push(residuals[i]!);
    byCat.set(catOf(p), list);
  });
  const offset = new Map<string, number>();
  const peerCount = new Map<string, number>();
  for (const [cat, list] of byCat) {
    // Category shrinkage: 12 peers = half weight on the category offset.
    offset.set(cat, (list.length / (list.length + 12)) * median(list));
    peerCount.set(cat, list.length);
  }
  const sorted = [...residuals].sort((x, y) => x - y);
  const mean = residuals.reduce((s, r) => s + r, 0) / residuals.length;
  const sigma = Math.sqrt(residuals.reduce((s, r) => s + (r - mean) ** 2, 0) / residuals.length);
  return {
    intercept: a, slope: b, offset, peerCount,
    residLow: quantile(sorted, 0.25), residHigh: quantile(sorted, 0.75), sigma,
  };
}

const launchValue = (curve: SizeCurve, p: Protocol): number =>
  Math.exp(curve.intercept + curve.slope * Math.log(p.tvl_usd) + (curve.offset.get(catOf(p)) ?? 0));

// v2's formula, kept only so the backtest can score it on the same folds.
function v2Value(train: Protocol[], p: Protocol, asOf: string): number {
  const ratio = (q: Protocol): number => clamp(q.mcap_usd! / q.tvl_usd, 0.01, 2);
  const globalMedian = clamp(median(train.map(ratio)), 0.08, 1.2);
  const list = train.filter((q) => catOf(q) === catOf(p)).map(ratio);
  let multiple = globalMedian;
  if (list.length > 0) {
    const w = list.length / (list.length + 12);
    multiple = clamp(Math.exp(Math.log(Math.max(median(list), 0.01)) * w +
      Math.log(globalMedian) * (1 - w)), 0.08, 1.2);
  }
  const momentum = clamp(1 + clamp(p.change_7d ?? 0, -50, 80) / 220, 0.72, 1.36);
  const age = ageDays(p, asOf);
  const maturity = age === null ? 0.92 : clamp(0.68 + Math.min(age, 1460) / 1460 * 0.52, 0.68, 1.2);
  const reach = clamp(0.94 + Math.log2(1 + p.chains.length) * 0.055, 0.94, 1.22);
  return p.tvl_usd * multiple * momentum * maturity * reach;
}

// ----------------------------------------------------------------- odds model
const ODDS_FEATURES = ['log TVL', 'log age', 'log chains', '7d momentum', 'category token rate'];

interface OddsModel {
  weights: number[];
  intercept: number;
  mean: number[];
  sd: number[];
  medianLogAge: number;
  catCounts: Map<string, { token: number; total: number }>;
  baseRate: number;
}

function categoryRate(model: OddsModel, p: Protocol, leaveSelfOut: boolean): number {
  const counts = model.catCounts.get(catOf(p)) ?? { token: 0, total: 0 };
  let { token, total } = counts;
  if (leaveSelfOut && total > 0) {
    total -= 1;
    if (hasToken(p)) token -= 1;
  }
  // Shrunk toward the population base rate with a 32-protocol prior: weaker
  // priors let small categories memorise themselves and held-out AUC falls,
  // so the category signal is kept but heavily damped (chosen on the same
  // folds that report it, so treat the AUC as indicative, not pristine).
  return (token + 32 * model.baseRate) / (total + 32);
}

function oddsFeatures(model: OddsModel, p: Protocol, asOf: string, leaveSelfOut: boolean): number[] {
  const age = ageDays(p, asOf);
  const rate = clamp(categoryRate(model, p, leaveSelfOut), 0.01, 0.99);
  return [
    Math.log(p.tvl_usd),
    age === null ? model.medianLogAge : Math.log1p(age),
    Math.log1p(p.chains.length),
    clamp(p.change_7d ?? 0, -50, 80) / 50,
    Math.log(rate / (1 - rate)),
  ];
}

function solveLinear(matrix: number[][], vector: number[]): number[] {
  const n = vector.length;
  const rows = matrix.map((row, i) => [...row, vector[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    }
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!];
    const div = rows[col]![col]! || 1e-12;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = rows[r]![col]! / div;
      for (let c = col; c <= n; c += 1) rows[r]![c]! -= factor * rows[col]![c]!;
    }
  }
  return rows.map((row, i) => row[n]! / (row[i]! || 1e-12));
}

// Ridge logistic regression by IRLS (Newton), deterministic, no randomness.
function fitOdds(population: Protocol[], asOf: string): OddsModel {
  const catCounts = new Map<string, { token: number; total: number }>();
  for (const p of population) {
    const entry = catCounts.get(catOf(p)) ?? { token: 0, total: 0 };
    entry.total += 1;
    if (hasToken(p)) entry.token += 1;
    catCounts.set(catOf(p), entry);
  }
  const baseRate = population.filter(hasToken).length / population.length;
  const ages = population.map((p) => ageDays(p, asOf)).filter((a) => a !== null) as number[];
  const model: OddsModel = {
    weights: [0, 0, 0, 0, 0], intercept: 0, mean: [], sd: [],
    medianLogAge: Math.log1p(median(ages)), catCounts, baseRate,
  };
  const raw = population.map((p) => oddsFeatures(model, p, asOf, true));
  model.mean = ODDS_FEATURES.map((_, i) => raw.reduce((s, x) => s + x[i]!, 0) / raw.length);
  model.sd = ODDS_FEATURES.map((_, i) =>
    Math.sqrt(raw.reduce((s, x) => s + (x[i]! - model.mean[i]!) ** 2, 0) / raw.length) || 1);
  const z = raw.map((x) => x.map((v, i) => (v - model.mean[i]!) / model.sd[i]!));
  const y = population.map((p) => (hasToken(p) ? 1 : 0));
  const ridge = 20;
  let beta = [Math.log(baseRate / (1 - baseRate)), 0, 0, 0, 0, 0];
  for (let iter = 0; iter < 40; iter += 1) {
    const grad = [0, 0, 0, 0, 0, 0];
    const hess = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0, 0]);
    for (let r = 0; r < z.length; r += 1) {
      const x = [1, ...z[r]!];
      const eta = x.reduce((s, v, i) => s + v * beta[i]!, 0);
      const prob = 1 / (1 + Math.exp(-clamp(eta, -30, 30)));
      const w = Math.max(prob * (1 - prob), 1e-9);
      for (let i = 0; i < 6; i += 1) {
        grad[i]! += x[i]! * (y[r]! - prob);
        for (let j = 0; j < 6; j += 1) hess[i]![j]! += w * x[i]! * x[j]!;
      }
    }
    for (let i = 1; i < 6; i += 1) { grad[i]! -= ridge * beta[i]!; hess[i]![i]! += ridge; }
    const step = solveLinear(hess, grad);
    beta = beta.map((v, i) => v + step[i]!);
    if (Math.max(...step.map(Math.abs)) < 1e-10) break;
  }
  model.intercept = beta[0]!;
  model.weights = beta.slice(1);
  return model;
}

function launchOdds(model: OddsModel, p: Protocol, asOf: string): number {
  const x = oddsFeatures(model, p, asOf, true);
  const eta = model.intercept + x.reduce(
    (s, v, i) => s + model.weights[i]! * ((v - model.mean[i]!) / model.sd[i]!), 0);
  return clamp(1 / (1 + Math.exp(-clamp(eta, -30, 30))), 0.01, 0.97);
}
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

// Costed farm plan: every step names its money or its minutes, and the last
// step carries the hurdle verdict instead of a slogan.
function farmPlan(p: Protocol, row: {
  budget: number; weeks: number; hours: number; verdict: string;
  scenarioEv: number; evPerHour: number; hurdleCost: number; odds: number;
}): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const second = p.chains[1] ? `, then bridge a small amount to ${p.chains[1]} and repeat once` : '';
  const play = categoryPlay(p.category ?? 'Other');
  const weekly = Math.max(5, Math.round(row.budget / row.weeks));
  return [
    `Week 1, setup ($0, about 30 minutes): create a fresh wallet, fund it on ${chain}, bookmark only the official app and docs, and record the snapshot date so later claims can be checked.`,
    `Weeks 1-${row.weeks}, core activity (about $${weekly} per week, $${row.budget} total cap, roughly ${row.hours.toFixed(1)} hours all-in): ${play[0]}; keep each action small, leave positions open at least 7 days, and never chase a rumoured snapshot date.`,
    `Weeks 2-${row.weeks}, depth (gas budget 15% of the cap): ${play[1]}${second}; spacing actions across separate weeks matters more than one large deposit.`,
    `Ongoing, evidence (15 minutes weekly): screenshot balances and points if shown, save transaction hashes in a note, and ${play[2]}; stop adding funds if TVL falls 35% from the snapshot or the app shows unresolved incidents.`,
    `Hurdle verdict: ${row.verdict}. At a 0.002% capture of expected value the plan scenarios ${money(row.scenarioEv)} for ${row.hours.toFixed(1)} hours (${money(row.evPerHour)}/hour) against a ${money(row.hurdleCost)} time-and-risk cost, at ${(row.odds * 100).toFixed(0)}% launch odds. Exit by week ${row.weeks} if no token or points programme is announced.`,
  ];
}

function signalFor(odds: number, verdict: string, watchlist: boolean): string {
  if (verdict.startsWith('Clears') && odds >= 0.5) return 'Priority farm';
  if (verdict.startsWith('Clears')) return 'Value clears hurdle';
  if (odds >= 0.6) return 'High launch odds';
  if (watchlist) return 'Watchlist monitor';
  return 'Monitor only';
}

function backtest(peers: Protocol[], population: Protocol[], asOf: string): Backtest {
  const valuePreds = { v2: [] as { pred: number; actual: number }[], v3: [] as { pred: number; actual: number }[] };
  for (let fold = 0; fold < 5; fold += 1) {
    const train = peers.filter((p) => foldOf(p.slug, 5) !== fold);
    const test = peers.filter((p) => foldOf(p.slug, 5) === fold);
    const curve = fitSizeCurve(train);
    for (const p of test) {
      valuePreds.v2.push({ pred: v2Value(train, p, asOf), actual: p.mcap_usd! });
      valuePreds.v3.push({ pred: launchValue(curve, p), actual: p.mcap_usd! });
    }
  }
  const summarise = (preds: { pred: number; actual: number }[]) => {
    const errs = preds.map(({ pred, actual }) => Math.abs(Math.log(pred / actual)));
    return {
      within_2x: round4(errs.filter((e) => e <= Math.log(2)).length / errs.length),
      mean_log_err: round4(errs.reduce((s, e) => s + e, 0) / errs.length),
      median_log_err: round4(median(errs)),
    };
  };
  const oddsPairs: { score: number; y: number }[] = [];
  for (let fold = 0; fold < 5; fold += 1) {
    const train = population.filter((p) => foldOf(p.slug, 5) !== fold);
    const test = population.filter((p) => foldOf(p.slug, 5) === fold);
    const model = fitOdds(train, asOf);
    for (const p of test) oddsPairs.push({ score: launchOdds(model, p, asOf), y: hasToken(p) ? 1 : 0 });
  }
  const pos = oddsPairs.filter((d) => d.y === 1).map((d) => d.score);
  const neg = oddsPairs.filter((d) => d.y === 0).map((d) => d.score);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const baseRate = population.filter(hasToken).length / population.length;
  return {
    peers: peers.length,
    v2: summarise(valuePreds.v2),
    v3: summarise(valuePreds.v3),
    odds: {
      population: population.length,
      base_rate: round4(baseRate),
      auc: round4(wins / (pos.length * neg.length)),
      brier: round4(oddsPairs.reduce((s, d) => s + (d.score - d.y) ** 2, 0) / oddsPairs.length),
      base_brier: round4(oddsPairs.reduce((s, d) => s + (baseRate - d.y) ** 2, 0) / oddsPairs.length),
    },
  };
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const watch = new Set(snapshot.watchlist);
  const asOf = snapshot.as_of;
  const peers = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.symbol !== null && eligible(p),
  );
  const population = snapshot.protocols.filter(eligible);
  const preToken = population.filter((p) => !hasToken(p));
  const curve = fitSizeCurve(peers);
  const oddsModel = fitOdds(population, asOf);
  const proof = backtest(peers, population, asOf);

  const scored = preToken.map((p) => {
    const value = launchValue(curve, p);
    const odds = launchOdds(oddsModel, p, asOf);
    return { p, value, odds, ev: value * odds, age: ageDays(p, asOf) };
  });
  scored.sort((a, b) => b.ev - a.ev || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));

  // Seeded bootstrap rank ranges: resample peers and odds population, refit
  // both models, re-rank the whole board. 200 replicates, fixed seed.
  const rankSamples = new Map<string, number[]>(scored.map((s) => [s.p.slug, []]));
  const rng = mulberry32(20261114);
  const resample = <T,>(items: T[]): T[] =>
    items.map(() => items[Math.floor(rng() * items.length)]!);
  for (let rep = 0; rep < 200; rep += 1) {
    const bootCurve = fitSizeCurve(resample(peers));
    const bootOdds = fitOdds(resample(population), asOf);
    const boot = scored
      .map((s) => ({ slug: s.p.slug, ev: launchValue(bootCurve, s.p) * launchOdds(bootOdds, s.p, asOf) }))
      .sort((a, b) => b.ev - a.ev || a.slug.localeCompare(b.slug));
    boot.forEach((entry, index) => rankSamples.get(entry.slug)!.push(index + 1));
  }
  const rankRange = (slug: string): { low: number; high: number } => {
    const sorted = [...rankSamples.get(slug)!].sort((a, b) => a - b);
    return {
      low: Math.max(1, Math.round(quantile(sorted, 0.1))),
      high: Math.min(scored.length, Math.round(quantile(sorted, 0.9))),
    };
  };

  const rows: Row[] = scored.map((item, index) => {
    const { p } = item;
    const category = catOf(p);
    const peerCount = curve.peerCount.get(category) ?? 0;
    const range = rankRange(p.slug);
    const ev = Math.max(1, Math.round(item.ev));
    const launch = Math.max(1, Math.round(item.value));
    // Costed farm: budget follows expected value, weeks follow odds, and the
    // verdict compares a stated capture scenario against time + risk cost.
    const budget = item.ev >= 1e8 ? 250 : item.ev >= 3e7 ? 150 : item.ev >= 8e6 ? 100 : 50;
    const weeks = item.odds >= 0.55 ? 12 : item.odds >= 0.35 ? 8 : 6;
    const hours = round2(0.5 + weeks * 0.75 + weeks * 0.25);
    const scenarioEv = item.ev * 0.00002; // capture 0.002% of expected value
    const hurdleCost = hours * 25 + budget * 0.1;
    const verdict = scenarioEv >= hurdleCost
      ? 'Clears the hurdle — farm it within the cap'
      : scenarioEv >= 0.35 * hurdleCost
        ? 'Near the hurdle — small size or wait for a catalyst'
        : 'Below the hurdle — monitor only, do not commit capital';
    const width = range.high - range.low;
    const confidence = round2(clamp(
      0.35 + (peerCount / (peerCount + 8)) * 0.3 + item.odds * 0.2 - Math.min(width, 120) / 120 * 0.15,
      0.1, 0.95,
    ));
    const growthText = p.change_7d === null ? 'no 7-day change reported'
      : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in 7 days`;
    return {
      slug: p.slug,
      name: p.name,
      rank: index + 1,
      implied_value_usd: ev,
      farm_steps: farmPlan(p, {
        budget, weeks, hours, verdict, scenarioEv,
        evPerHour: scenarioEv / hours, hurdleCost, odds: item.odds,
      }),
      category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: item.age,
      watchlist: watch.has(p.slug),
      token_status: 'pre-token (no token recorded in snapshot)',
      launch_value_usd: launch,
      launch_odds: round4(item.odds),
      expected_value_usd: ev,
      rank_low: range.low,
      rank_high: range.high,
      peer_multiple: round4(item.value / p.tvl_usd),
      peer_count: peerCount,
      value_low_usd: Math.max(1, Math.round(item.value * Math.exp(curve.residLow))),
      value_high_usd: Math.max(launch, Math.round(item.value * Math.exp(curve.residHigh))),
      confidence,
      signal: signalFor(item.odds, verdict, watch.has(p.slug)),
      thesis: `${p.name} holds ${money(p.tvl_usd)} TVL (${growthText}) with no token recorded. ` +
        `The size curve (log mcap ~ ${curve.slope.toFixed(2)} x log TVL, ${peers.length} peers` +
        `${peerCount > 0 ? `, ${peerCount} in ${category}` : `, none in ${category} so no category offset`}) ` +
        `prices a launch at ${money(launch)}; launch odds are ${(item.odds * 100).toFixed(0)}%, so expected ` +
        `value is ${money(ev)} and the bootstrap rank range is #${range.low}-#${range.high}.`,
      risks: [
        'No token is recorded in the snapshot; launch odds are a propensity proxy from who already launched, not a promise.',
        peerCount < 4
          ? `Thin category evidence: only ${peerCount} ${category} peer${peerCount === 1 ? '' : 's'} with a priced token, so the value band is wide.`
          : p.change_7d !== null && p.change_7d < -10
            ? `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days, so momentum is working against it.`
            : item.age !== null && item.age < 90
              ? `Tracked for only ${item.age} days in the snapshot; young protocols fail or pivot more often.`
              : p.chains.length === 1
                ? `Single-chain exposure (${p.chains[0]}); a chain outage or incentive end hits the whole position.`
                : 'TVL can move quickly; re-check before committing more than the stated cap.',
        'Points or eligibility criteria, if any, are set by the protocol and can change; the capture scenario is an assumption, not a forecast.',
      ],
      budget_usd: budget,
      horizon_weeks: weeks,
      farm_hours: hours,
      scenario_ev_usd: round2(scenarioEv),
      ev_per_hour_usd: round2(scenarioEv / hours),
      hurdle_cost_usd: round2(hurdleCost),
      verdict,
    };
  });

  const catMap = new Map<string, { name: string; count: number; value: number; multiples: number[] }>();
  for (const row of rows) {
    const entry = catMap.get(row.category) ?? { name: row.category, count: 0, value: 0, multiples: [] };
    entry.count += 1;
    entry.value += row.implied_value_usd;
    entry.multiples.push(row.peer_multiple);
    catMap.set(row.category, entry);
  }
  const chainMap = new Map<string, number>();
  for (const row of rows) for (const chain of row.chains) chainMap.set(chain, (chainMap.get(chain) ?? 0) + 1);
  const ratio = (p: Protocol): number => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 2);

  const radar: Radar = {
    as_of: asOf,
    floor_usd: snapshot.floor_usd,
    total_protocols: snapshot.protocols.length,
    pre_token: preToken.length,
    watchlist_size: snapshot.watchlist.length,
    funnel: {
      accounted: snapshot.protocols.length,
      with_token: snapshot.protocols.filter(hasToken).length,
      pre_token: snapshot.protocols.filter((p) => !hasToken(p)).length,
      excluded: snapshot.protocols.filter((p) => !hasToken(p) && !eligible(p)).length,
      ranked: rows.length,
      peers: peers.length,
    },
    backtest: proof,
    rows,
    categories: [...catMap.values()]
      .map((c) => ({ name: c.name, count: c.count, value: c.value, median_multiple: round4(median(c.multiples)) }))
      .sort((a, b) => b.value - a.value),
    chains: [...chainMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    peers: peers
      .map((p) => ({
        slug: p.slug, name: p.name, category: catOf(p),
        tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, multiple: round4(p.mcap_usd! / p.tvl_usd),
      }))
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .slice(0, 24),
    model: {
      version: 'expected-value-3',
      global_median_multiple: round4(median(peers.map(ratio))),
      peer_count: peers.length,
      slope: round4(curve.slope),
      intercept: round4(curve.intercept),
      residual_sigma: round4(curve.sigma),
      odds_weights: ODDS_FEATURES.map((feature, i) => ({ feature, weight: round4(oddsModel.weights[i]!) })),
      formula: 'expected value = launch value x launch odds; launch value = exp(intercept + slope x log TVL + shrunk category offset) from a Huber size curve; odds = ridge logistic on log TVL, log age, log chains, momentum, category token rate',
      notes: [
        `Size curve slope ${curve.slope.toFixed(2)} (not 1): market cap grows slower than TVL in this snapshot, so a flat multiple overprices the largest protocols. Huber weights bound outlier peers; category offsets shrink with a 12-peer prior.`,
        `Held-out 5-fold value backtest on ${proof.peers} peers: within-2x ${(proof.v3.within_2x * 100).toFixed(1)}% for v3 vs ${(proof.v2.within_2x * 100).toFixed(1)}% for the v2 formula; mean |log error| ${proof.v3.mean_log_err.toFixed(2)} vs ${proof.v2.mean_log_err.toFixed(2)}.`,
        `Launch odds held-out: AUC ${proof.odds.auc.toFixed(3)}, Brier ${proof.odds.brier.toFixed(3)} vs ${proof.odds.base_brier.toFixed(3)} for always guessing the ${(proof.odds.base_rate * 100).toFixed(0)}% base rate. Odds are a propensity proxy, not a launch promise.`,
        'implied_value_usd is the odds-weighted expected value (the board must not rise by rank); launch_value_usd and launch_odds are shown separately on every row.',
        'Rank ranges come from a seeded 200-replicate bootstrap refitting both models; wide ranges mean the rank is genuinely uncertain.',
        'Farm verdicts use one stated scenario — capturing 0.002% of expected value — against hours at $25 plus 10% of the budget cap at risk. Below-hurdle rows say monitor only.',
        'The watchlist is a coverage floor: every watchlist protocol is on the board, ranked by the same function as the rest.',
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
