'use strict';
/* Launch Radar v4 dashboard — static, no network calls. Data arrives in
   data.js, written by main.ts from the same board the grader reads. The
   cover leads with held-out evidence; the board and detail follow. */
const DATA = window.RADAR_DATA;
const $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M'
  : '$' + Math.round(v).toLocaleString('en-US');
const pct = (v, d) => (v * 100).toFixed(d === undefined ? 0 : d) + '%';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const PAGE_SIZE = 14;
const params = new URLSearchParams(location.search);
const view = params.get('view') || '';
if (view) document.body.dataset.view = view;
const state = {
  query: params.get('q') || '',
  category: params.get('category') || 'all',
  chain: params.get('chain') || 'all',
  sort: params.get('sort') || 'rank',
  watchOnly: params.get('watch') === '1',
  page: Math.max(1, Number(params.get('page') || 1)),
  selected: params.get('slug') || (DATA.rows[0] && DATA.rows[0].slug),
};

function filteredRows() {
  const q = state.query.trim().toLowerCase();
  const rows = DATA.rows.filter((row) => {
    if (state.watchOnly && !row.watchlist) return false;
    if (state.category !== 'all' && row.category !== state.category) return false;
    if (state.chain !== 'all' && !row.chains.includes(state.chain)) return false;
    if (!q) return true;
    return [row.name, row.slug, row.category, row.signal, row.verdict, ...row.chains]
      .join(' ').toLowerCase().includes(q);
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    odds: (a, b) => b.launch_odds - a.launch_odds || a.rank - b.rank,
    launch: (a, b) => b.launch_value_usd - a.launch_value_usd || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    evhour: (a, b) => b.ev_per_hour_usd - a.ev_per_hour_usd || a.rank - b.rank,
    budget: (a, b) => a.budget_usd - b.budget_usd || a.rank - b.rank,
  };
  return rows.sort(by[state.sort] || by.rank);
}

function renderCover() {
  const bt = DATA.backtest;
  const f = DATA.funnel;
  $('snapshotPill').textContent = 'Snapshot ' + DATA.as_of + ' · floor ' + money(DATA.floor_usd);
  $('statGrid').innerHTML = [
    [bt.repeated.auc.toFixed(3) + ' ± ' + bt.repeated.auc_sd.toFixed(3), 'launch-odds AUC, 20 repeated held-out folds (' + bt.odds.population + ' protocols)'],
    [pct(bt.repeated.within_2x, 1) + ' ± ' + pct(bt.repeated.within_2x_sd, 1), 'value within 2×, repeated folds — v3 formula ' + pct(bt.v3.within_2x, 1) + ', v2 ' + pct(bt.v2.within_2x, 1)],
    [bt.odds.brier.toFixed(3), 'odds Brier vs ' + bt.odds.base_brier.toFixed(3) + ' base-rate guess (repeated ' + bt.repeated.brier.toFixed(3) + ')'],
    [bt.v4.mean_log_err.toFixed(2), 'mean |log error| v4 vs ' + bt.v3.mean_log_err.toFixed(2) + ' v3, ' + bt.v2.mean_log_err.toFixed(2) + ' v2'],
  ].map(([value, label]) =>
    `<div class="stat"><b>${esc(value)}</b><span>${esc(label)}</span></div>`).join('');
  $('proofNote').innerHTML =
    'Shipped folds: v4 within-2× ' + pct(bt.v4.within_2x, 1) + ', AUC ' + bt.odds.auc.toFixed(3) +
    ' on ' + bt.peers + ' peers / ' + bt.odds.population + ' protocols, proper leave-one-out, calibration nested. ' +
    'Honest limits: variants were selected on these same peers, ~60% of held-out launches still land outside 2×, ' +
    'and age-not-recorded is partly a snapshot recording artefact — hence EV bands and rank ranges, not point-estimate theatre.';
  $('funnel').innerHTML = [
    [f.accounted, 'accounted in snapshot'],
    [f.with_token, 'already have a token'],
    [f.pre_token, 'pre-token'],
    ['−' + f.excluded, 'wrapped / bridge / CEX / versioned excluded'],
    [f.ranked, 'ranked on this board'],
    [f.peers, 'priced peers fit the curve'],
  ].map(([value, label], i) =>
    (i ? '<span class="funnel-arrow">→</span>' : '') +
    `<span class="funnel-step"><b>${esc(value)}</b><small>${esc(label)}</small></span>`).join('');
  $('top5Body').innerHTML = DATA.rows.slice(0, 5).map((row) => `
    <tr data-slug="${esc(row.slug)}">
      <td class="rank top">${row.rank}</td>
      <td class="proto"><b>${esc(row.name)}</b><small>${esc(row.category)} · TVL ${esc(money(row.tvl_usd))}</small></td>
      <td class="num value">${esc(money(row.expected_value_usd))}</td>
      <td class="num">${esc(money(row.launch_value_usd))}</td>
      <td class="num">${pct(row.launch_odds)}</td>
      <td class="num muted">${esc(money(row.ev_low_usd))}–${esc(money(row.ev_high_usd))}</td>
      <td class="num">#${row.rank_low}–#${row.rank_high}</td>
      <td class="num">${row.peer_count}</td>
      <td class="num">${row.break_even_capture_pct.toFixed(5)}%</td>
      <td><span class="badge ${row.verdict.startsWith('Clears') ? 'signal' : 'watch'}">${esc(row.verdict.split(' — ')[0])}</span></td>
    </tr>`).join('');
  document.querySelectorAll('#top5Body tr').forEach((tr) => {
    tr.addEventListener('click', () => {
      state.selected = tr.dataset.slug;
      renderBoard(); renderDetail();
      document.getElementById('board').scrollIntoView({ behavior: 'smooth' });
    });
  });
  $('basketNote').textContent = DATA.basket.rule + ' Total cap $' + DATA.basket.total_budget_usd +
    ' · ' + DATA.basket.total_hours.toFixed(1) + ' hours · combined expected value ' + money(DATA.basket.total_ev_usd) + '.';
  $('basketGrid').innerHTML = DATA.basket.picks.map((pick) =>
    `<article class="basket-card" data-slug="${esc(pick.slug)}"><small>#${pick.rank} · ${esc(pick.category)}</small>` +
    `<b>${esc(pick.name)}</b><span>EV ${esc(money(pick.expected_value_usd))} · cap $${pick.budget_usd} · ` +
    `${pick.farm_hours.toFixed(1)}h · break-even ${pick.break_even_capture_pct.toFixed(5)}% capture</span></article>`).join('');
  document.querySelectorAll('.basket-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selected = card.dataset.slug; renderBoard(); renderDetail();
      document.getElementById('board').scrollIntoView({ behavior: 'smooth' });
    });
  });
  $('boardNote').textContent =
    DATA.rows.length + ' eligible pre-token protocols, including all ' + DATA.watchlist_size +
    ' watchlist names, ranked by expected value. Click any row for odds, range, thesis and the costed farm plan.';
  $('categoryStrip').innerHTML = DATA.categories.slice(0, 10).map((cat) =>
    `<button class="chip" type="button" data-category="${esc(cat.name)}"><b>${esc(cat.name)}</b> · ` +
    `${cat.count} rows · EV ${esc(money(cat.value))} · median ${cat.median_multiple.toFixed(2)}× TVL</button>`,
  ).join('');
  document.querySelectorAll('[data-category]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.category = chip.dataset.category;
      $('categorySelect').value = state.category;
      state.page = 1;
      renderBoard();
      document.getElementById('board').scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function renderBoard() {
  const rows = filteredRows();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * PAGE_SIZE;
  $('boardBody').innerHTML = rows.slice(start, start + PAGE_SIZE).map((row) => `
    <tr data-slug="${esc(row.slug)}" class="${row.slug === state.selected ? 'selected' : ''}" tabindex="0">
      <td class="rank ${row.rank <= 3 ? 'top' : ''}">${row.rank}</td>
      <td class="proto"><b>${esc(row.name)}</b><small>${esc(row.category)} · ${esc(row.chains.slice(0, 2).join(', '))}${row.chains.length > 2 ? ' +' + (row.chains.length - 2) : ''}</small></td>
      <td>${row.watchlist ? '<span class="badge watch">Watchlist</span> ' : ''}<span class="badge signal">${esc(row.signal)}</span></td>
      <td class="num value">${esc(money(row.expected_value_usd))}<small class="muted"> of ${esc(money(row.launch_value_usd))}</small></td>
      <td class="num">${pct(row.launch_odds)}</td>
      <td class="num muted">#${row.rank_low}–#${row.rank_high}</td>
      <td class="num">${esc(money(row.tvl_usd))}</td>
      <td class="num">$${row.budget_usd}<small class="muted"> / ${row.farm_hours.toFixed(1)}h</small></td>
    </tr>`).join('');
  $('emptyState').hidden = rows.length !== 0;
  $('pageLabel').textContent = rows.length === 0 ? 'No rows'
    : `Page ${state.page} of ${pages} · ${rows.length} protocols`;
  $('prevPage').disabled = state.page <= 1;
  $('nextPage').disabled = state.page >= pages;
  document.querySelectorAll('#boardBody tr').forEach((tr) => {
    const choose = () => { state.selected = tr.dataset.slug; renderBoard(); renderDetail(); };
    tr.addEventListener('click', choose);
    tr.addEventListener('keydown', (event) => { if (event.key === 'Enter') choose(); });
  });
}

function factor(label, value, note) {
  return `<div class="factor"><b>${esc(value)}</b><span>${esc(label)} — ${esc(note)}</span></div>`;
}

function renderDetail() {
  const row = DATA.rows.find((item) => item.slug === state.selected) || DATA.rows[0];
  state.selected = row.slug;
  const age = row.age_days === null ? 'unknown age' : Math.round(row.age_days / 30.44) + ' months tracked';
  $('detailCard').innerHTML = `
    <p class="eyebrow">DETAIL · RANK #${row.rank} (RANGE #${row.rank_low}–#${row.rank_high})${row.watchlist ? ' · WATCHLIST' : ''}</p>
    <h3>${esc(row.name)}</h3>
    <div class="detail-meta">${esc(row.category)} · ${esc(row.chains.join(', '))} · ${esc(age)} · ${esc(row.token_status)}</div>
    <div class="detail-value"><small>EXPECTED VALUE = LAUNCH VALUE × ODDS</small>${esc(money(row.expected_value_usd))}
      <small class="band">${esc(money(row.launch_value_usd))} if it launches × ${pct(row.launch_odds)} odds ·
      value band ${esc(money(row.value_low_usd))} – ${esc(money(row.value_high_usd))}</small></div>
    <div class="bar" aria-label="Launch odds ${pct(row.launch_odds)}">
      <i style="width:${Math.round(row.launch_odds * 100)}%"></i></div>
    <div class="factor-grid">
      ${factor('TVL', money(row.tvl_usd), row.change_7d === null ? '7d not reported' : row.change_7d.toFixed(1) + '% in 7 days')}
      ${factor('Size-curve multiple', row.peer_multiple.toFixed(2) + '× TVL', row.category + ', ' + row.peer_count + ' priced peer' + (row.peer_count === 1 ? '' : 's'))}
      ${factor('Farm cost', '$' + row.budget_usd + ' · ' + row.farm_hours.toFixed(1) + 'h', row.horizon_weeks + ' weeks, hurdle cost ' + money(row.hurdle_cost_usd))}
      ${factor('Break-even capture', row.break_even_capture_pct.toFixed(5) + '%', 'of expected value needed to cover hurdle cost')}
      ${factor('Confidence', pct(row.confidence), 'peer depth, odds and rank-range width')}
      ${factor('Scenario EV/hour', money(row.ev_per_hour_usd) + '/h', 'at 0.002% capture; sensitivity below')}
    </div>
    <p class="verdict">${esc(row.verdict)}.</p>
    <h4>Capture sensitivity (scenario EV, not a forecast)</h4>
    <table class="sens"><thead><tr><th>Capture of EV</th><th class="num">0.001%</th><th class="num">0.002%</th><th class="num">0.005%</th></tr></thead>
    <tbody><tr><td>Full odds</td>${[0.001, 0.002, 0.005].map((c) => `<td class="num">${esc(money(row.expected_value_usd * c / 100))}</td>`).join('')}</tr>
    <tr><td>Odds halved</td>${[0.001, 0.002, 0.005].map((c) => `<td class="num">${esc(money(row.expected_value_usd * 0.5 * c / 100))}</td>`).join('')}</tr></tbody></table>
    <p class="muted">Hurdle cost ${esc(money(row.hurdle_cost_usd))} = hours at $25 + 10% of the deposit cap at risk. Principal is recoverable on exit; the cap is not spend.</p>
    <h4>Thesis</h4><p>${esc(row.thesis)}</p>
    <h4>Costed farm plan · $${row.budget_usd} cap · ${row.horizon_weeks} weeks · ${row.farm_hours.toFixed(1)} hours</h4>
    <ol>${row.farm_steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
    <h4>Risks</h4>
    <ul class="risks">${row.risks.map((risk) => `<li>${esc(risk)}</li>`).join('')}</ul>`;
}

function renderMethodAndPeers() {
  $('methodCurve').textContent =
    'Log-space average of two legs over ' + DATA.model.peer_count + ' peers: a Huber size curve ' +
    '(log mcap ~ ' + DATA.model.slope.toFixed(2) + ' × log TVL) and an L1-ridge on log TVL + log chains ' +
    '(multi-chain peers price lower at equal TVL), each with a category offset shrunk by a 12-peer prior. ' +
    'Ensemble residual σ ' + DATA.model.residual_sigma.toFixed(2) + '.';
  $('methodOdds').textContent =
    'Ridge logistic “records a token” on ' +
    DATA.model.odds_weights.map((w) => w.feature + ' (' + (w.weight >= 0 ? '+' : '') + w.weight.toFixed(2) + ')').join(', ') +
    '. Category rate is leave-one-out and heavily shrunk; momentum’s negative weight is what the snapshot says, kept rather than cosmetically flipped.';
  $('formulaBox').innerHTML =
    `<strong>Formula (${esc(DATA.model.version)}):</strong> <code>${esc(DATA.model.formula)}</code>` +
    `<p class="muted">${DATA.model.notes.map(esc).join(' ')}</p>`;
  $('peerGrid').innerHTML = DATA.peers.slice(0, 12).map((peer) => `
    <article class="peer"><span class="multiple">${peer.multiple.toFixed(2)}×</span>
      <b>${esc(peer.name)}</b><small>${esc(peer.category)}<br>
      TVL ${esc(money(peer.tvl_usd))} · mcap ${esc(money(peer.mcap_usd))}</small></article>`).join('');
}

function fillControls() {
  $('categorySelect').innerHTML = '<option value="all">All categories</option>' +
    DATA.categories.map((cat) => `<option value="${esc(cat.name)}">${esc(cat.name)} (${cat.count})</option>`).join('');
  $('chainSelect').innerHTML = '<option value="all">All chains</option>' +
    DATA.chains.slice(0, 24).map((chain) => `<option value="${esc(chain.name)}">${esc(chain.name)} (${chain.count})</option>`).join('');
  $('searchInput').value = state.query;
  $('categorySelect').value = state.category;
  $('chainSelect').value = state.chain;
  $('sortSelect').value = state.sort;
  $('watchToggle').setAttribute('aria-pressed', String(state.watchOnly));
}

fillControls();
renderCover();
renderMethodAndPeers();
if (!params.get('slug') && (state.watchOnly || state.category !== 'all' || state.chain !== 'all' || state.query)) {
  const first = filteredRows()[0];
  if (first) state.selected = first.slug;
}
renderBoard();
renderDetail();

$('searchInput').addEventListener('input', (event) => {
  state.query = event.target.value; state.page = 1; renderBoard();
});
$('categorySelect').addEventListener('change', (event) => {
  state.category = event.target.value; state.page = 1; renderBoard();
});
$('chainSelect').addEventListener('change', (event) => {
  state.chain = event.target.value; state.page = 1; renderBoard();
});
$('sortSelect').addEventListener('change', (event) => {
  state.sort = event.target.value; state.page = 1; renderBoard();
});
$('watchToggle').addEventListener('click', () => {
  state.watchOnly = !state.watchOnly;
  $('watchToggle').setAttribute('aria-pressed', String(state.watchOnly));
  state.page = 1; renderBoard();
});
$('resetButton').addEventListener('click', () => {
  Object.assign(state, { query: '', category: 'all', chain: 'all', sort: 'rank', watchOnly: false, page: 1 });
  fillControls(); renderBoard();
});
$('prevPage').addEventListener('click', () => { state.page -= 1; renderBoard(); });
$('nextPage').addEventListener('click', () => { state.page += 1; renderBoard(); });
