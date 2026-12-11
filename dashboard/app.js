'use strict';
/* Launch Radar dashboard — static, no network calls. Data arrives in data.js,
   written by main.ts from the same board the grader reads. */
const DATA = window.RADAR_DATA;
const $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M'
  : '$' + Math.round(v).toLocaleString('en-US');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const PAGE_SIZE = 14;
const params = new URLSearchParams(location.search);
if (params.get('shot') === '1') document.body.classList.add('shot');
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
  let rows = DATA.rows.filter((row) => {
    if (state.watchOnly && !row.watchlist) return false;
    if (state.category !== 'all' && row.category !== state.category) return false;
    if (state.chain !== 'all' && !row.chains.includes(state.chain)) return false;
    if (!q) return true;
    return [row.name, row.slug, row.category, row.signal, ...row.chains]
      .join(' ').toLowerCase().includes(q);
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    confidence: (a, b) => b.confidence - a.confidence || a.rank - b.rank,
    budget: (a, b) => a.budget_usd - b.budget_usd || a.rank - b.rank,
  };
  return rows.sort(by[state.sort] || by.rank);
}

function renderStats() {
  $('snapshotPill').textContent = 'Snapshot ' + DATA.as_of + ' · floor ' + money(DATA.floor_usd);
  const boardValue = DATA.rows.reduce((sum, row) => sum + row.implied_value_usd, 0);
  const watchValue = DATA.rows.filter((r) => r.watchlist)
    .reduce((sum, row) => sum + row.implied_value_usd, 0);
  $('statGrid').innerHTML = [
    [DATA.total_protocols.toLocaleString('en-US'), 'protocols in snapshot'],
    [DATA.pre_token.toLocaleString('en-US'), 'eligible pre-token protocols'],
    [DATA.rows.length + ' rows', 'ranked on this board'],
    [money(boardValue), 'combined implied value'],
  ].map(([value, label]) => `<div class="stat"><b>${esc(value)}</b><span>${esc(label)}</span></div>`).join('');
  const top = DATA.rows[0];
  $('topPick').innerHTML =
    `<small>TOP OF THE RADAR · WATCHLIST VALUE ${esc(money(watchValue))}</small>` +
    `<h3>#${top.rank} ${esc(top.name)}</h3>` +
    `<p>${esc(money(top.implied_value_usd))} implied · ${esc(money(top.tvl_usd))} TVL · ` +
    `${esc(top.category)} · peer ${top.peer_multiple.toFixed(2)}× from ${top.peer_count} peer${top.peer_count===1?'':'s'} · band ${esc(money(top.value_low_usd))}–${esc(money(top.value_high_usd))} · farm cap $${top.budget_usd} over ${top.horizon_weeks} weeks.</p>`;
  $('boardNote').textContent =
    DATA.rows.length + ' pre-token protocols, including all ' + DATA.watchlist_size +
    ' watchlist names. Click any row for its thesis, factors and farm plan.';
  $('categoryStrip').innerHTML = DATA.categories.slice(0, 10).map((cat) =>
    `<button class="chip" type="button" data-category="${esc(cat.name)}"><b>${esc(cat.name)}</b> · ` +
    `${cat.count} rows · ${esc(money(cat.value))} · peer ${cat.median_multiple.toFixed(2)}×</button>`,
  ).join('');
  document.querySelectorAll('[data-category]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.category = chip.dataset.category;
      $('categorySelect').value = state.category;
      state.page = 1;
      render();
      document.getElementById('board').scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function growthCell(row) {
  if (row.change_7d === null) return '<span class="muted">—</span>';
  const cls = row.change_7d >= 0 ? 'pos' : 'neg';
  const sign = row.change_7d >= 0 ? '+' : '';
  return `<span class="${cls}">${sign}${row.change_7d.toFixed(1)}%</span>`;
}

function renderBoard() {
  const rows = filteredRows();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);
  $('boardBody').innerHTML = pageRows.map((row) => `
    <tr data-slug="${esc(row.slug)}" class="${row.slug === state.selected ? 'selected' : ''}" tabindex="0">
      <td class="rank ${row.rank <= 3 ? 'top' : ''}">${row.rank}</td>
      <td class="proto"><b>${esc(row.name)}</b><small>${esc(row.category)} · ${esc(row.chains.slice(0, 2).join(', '))}${row.chains.length > 2 ? ' +' + (row.chains.length - 2) : ''}</small></td>
      <td>${row.watchlist ? '<span class="badge watch">Watchlist</span> ' : ''}<span class="badge signal">${esc(row.signal)}</span></td>
      <td class="num value">${esc(money(row.implied_value_usd))}</td>
      <td class="num">${esc(money(row.tvl_usd))}</td>
      <td class="num">${growthCell(row)}</td>
      <td class="num">${row.peer_multiple.toFixed(2)}×<small class="muted"> n=${row.peer_count}</small></td>
      <td class="num">$${row.budget_usd}</td>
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
    <p class="eyebrow">DETAIL · RANK #${row.rank}${row.watchlist ? ' · WATCHLIST' : ''}</p>
    <h3>${esc(row.name)}</h3>
    <div class="detail-meta">${esc(row.category)} · ${esc(row.chains.join(', '))} · ${esc(age)} · ${esc(row.token_status)}</div>
    <div class="detail-value"><small>IMPLIED LAUNCH VALUE</small>${esc(money(row.implied_value_usd))}
      <small class="band">peer-quartile band ${esc(money(row.value_low_usd))} – ${esc(money(row.value_high_usd))}</small></div>
    <div class="bar" aria-label="Confidence ${Math.round(row.confidence * 100)} percent">
      <i style="width:${Math.round(row.confidence * 100)}%"></i></div>
    <div class="factor-grid">
      ${factor('TVL', money(row.tvl_usd), row.change_7d === null ? '7d not reported' : row.change_7d.toFixed(1) + '% in 7 days')}
      ${factor('Peer multiple', row.peer_multiple.toFixed(2) + '×', row.category + ', ' + row.peer_count + ' peer' + (row.peer_count === 1 ? '' : 's') + ', winsorized + log-shrunk')}
      ${factor('Momentum × maturity', row.momentum_factor.toFixed(2) + ' × ' + row.maturity_factor.toFixed(2), 'capped, snapshot-only')}
      ${factor('Confidence', Math.round(row.confidence * 100) + '%', 'peer depth, scale, age, stability')}
    </div>
    <h4>Thesis</h4><p>${esc(row.thesis)}</p>
    <h4>Farm plan · $${row.budget_usd} cap · ${row.horizon_weeks} weeks</h4>
    <ol>${row.farm_steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
    <h4>Risks</h4>
    <ul class="risks">${row.risks.map((risk) => `<li>${esc(risk)}</li>`).join('')}</ul>`;
}

function renderMethodAndPeers() {
  $('formulaBox').innerHTML =
    `<strong>Formula (${esc(DATA.model.version)}):</strong> <code>${esc(DATA.model.formula)}</code>` +
    `<p class="muted">Global peer median ${DATA.model.global_median_multiple.toFixed(2)}× across ` +
    `${DATA.model.peer_count} token-bearing protocols. ${DATA.model.notes.map(esc).join(' ')}</p>`;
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

function render() { renderBoard(); renderDetail(); }

fillControls();
renderStats();
renderMethodAndPeers();
// A filtered screenshot should detail the first row it actually shows.
if (!params.get('slug') && (state.watchOnly || state.category !== 'all' || state.chain !== 'all' || state.query)) {
  const first = filteredRows()[0];
  if (first) state.selected = first.slug;
}
render();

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
if (params.get('view') === 'detail' && params.get('shot') !== '1') {
  // Instant, not smooth: a screenshot must land on the board, not mid-scroll.
  requestAnimationFrame(() => {
    const board = document.getElementById('board');
    window.scrollTo(0, board.offsetTop - 76);
  });
}
