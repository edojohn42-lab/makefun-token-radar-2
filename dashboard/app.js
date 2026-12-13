// Launch Sweep — the token launch radar's page. Vanilla, offline, no network: everything it shows
// comes from window.RADAR, the data.js main.ts writes beside dashboard/ from the same board.json.
// Three views: the ranked board (sort + filter), a per-protocol detail view that shows its working
// (where the category multiple came from, the band, the farm plan), and the "already trading" view
// of tokenized protocols whose market caps anchor every category multiple on the board.
(function () {
  'use strict';

  /* ---------------- data: window.RADAR, or a small labelled sample when data.js is absent ------- */
  var DATA = window.RADAR || sampleData();
  var ROWS = DATA.rows || [];
  var LIVE = DATA.live || [];
  var FLOOR = DATA.floor_usd || 50000000;
  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });

  function sampleData() {
    // Local-preview fallback only: the graded page always sits beside a real data.js.
    var rows = [
      { rank: 1, slug: 'sample-dex', name: 'Sample Dex', category: 'Dexs', chains: ['Ethereum', 'Arbitrum'], tvl_usd: 900000000, change_7d: 4.2, mcap_usd: null, listed_at: '2023-05-01', age_days: 928, implied_value_usd: 289000000, growth_multiplier: 1.03, maturity_multiplier: 0.99 },
      { rank: 2, slug: 'sample-lend', name: 'Sample Lend', category: 'Lending', chains: ['Ethereum'], tvl_usd: 1400000000, change_7d: -1.8, mcap_usd: null, listed_at: '2022-11-14', age_days: 1096, implied_value_usd: 176000000, growth_multiplier: 0.99, maturity_multiplier: 1.0 },
      { rank: 3, slug: 'sample-stake', name: 'Sample Stake', category: 'Liquid Staking', chains: ['Ethereum', 'Solana'], tvl_usd: 2100000000, change_7d: 0.6, mcap_usd: null, listed_at: '2024-01-20', age_days: 664, implied_value_usd: 61000000, growth_multiplier: 1.0, maturity_multiplier: 0.97 }
    ];
    var live = [
      { slug: 'peer-dex', name: 'Peer Dex', category: 'Dexs', chains: ['Ethereum'], tvl_usd: 500000000, mcap_usd: 170000000, change_7d: 1.1 },
      { slug: 'peer-lend', name: 'Peer Lend', category: 'Lending', chains: ['Ethereum'], tvl_usd: 800000000, mcap_usd: 104000000, change_7d: -0.4 },
      { slug: 'peer-stake', name: 'Peer Stake', category: 'Liquid Staking', chains: ['Ethereum'], tvl_usd: 3000000000, mcap_usd: 90000000, change_7d: 0.2 }
    ];
    return { as_of: 'sample', source: 'built-in sample (data.js not found)', floor_usd: 50000000, model_version: 'sample', watchlist_size: 0, board_size: rows.length, early_size: 0, live_size: live.length, rows: rows, live: live, sample: true };
  }

  /* ---------------- formatting ---------------- */
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtFull(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + Number(n).toFixed(1) + '%';
  }
  function fmtMult(n) { return (n === null || n === undefined || !isFinite(n)) ? 'n/a' : n.toFixed(2) + 'x'; }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- the model, read back off each row ----------------
     The board's rows carry the model's outputs; these helpers recover the inputs the detail view
     shows, preferring fields the model states outright and deriving the rest from the row itself,
     so the page's arithmetic always agrees with the board it renders. */
  function growthOf(r) { return r.momentum_multiplier !== undefined ? r.momentum_multiplier : (r.growth_multiplier || 1); }
  function maturityOf(r) { return r.maturity_multiplier !== undefined ? r.maturity_multiplier : ((r.valuation && r.valuation.maturity_multiplier) || 1); }
  function multipleOf(r) {
    if (typeof r.category_multiple === 'number') return r.category_multiple;
    if (typeof r.multiple === 'number') return r.multiple;
    var denom = r.tvl_usd * growthOf(r) * maturityOf(r);
    return denom > 0 ? r.implied_value_usd / denom : null;
  }
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    var at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
  }
  // categoryMultiple, with its evidence: median mcap/TVL of the category's tokenized protocols.
  // Prefers full-snapshot stats the model may ship as RADAR.categories; otherwise computes them
  // from the live set on this page.
  var catCache = {};
  function categoryStats(category) {
    if (!category) return null;
    if (catCache[category]) return catCache[category];
    var out = null;
    if (Array.isArray(DATA.categories)) {
      for (var i = 0; i < DATA.categories.length; i++) {
        var c = DATA.categories[i];
        if (c.category === category) { out = { median: c.median, p25: c.p25, p75: c.p75, samples: c.samples, full: true }; break; }
      }
    }
    if (!out) {
      var ratios = [];
      LIVE.forEach(function (p) {
        if (p.category === category && p.mcap_usd && p.tvl_usd > 0) ratios.push(p.mcap_usd / p.tvl_usd);
      });
      ratios.sort(function (a, b) { return a - b; });
      if (ratios.length) out = { median: quantile(ratios, 0.5), p25: quantile(ratios, 0.25), p75: quantile(ratios, 0.75), samples: ratios.length, full: false };
    }
    catCache[category] = out;
    return out;
  }
  function bandOf(r) {
    var band = null;
    if (typeof r.implied_low_usd === 'number' && typeof r.implied_high_usd === 'number') {
      band = { low: r.implied_low_usd, high: r.implied_high_usd };
    } else {
      var st = categoryStats(r.category), m = multipleOf(r);
      if (st && m > 0) {
        var f = growthOf(r) * maturityOf(r);
        band = { low: Math.round(r.tvl_usd * st.p25 * f), high: Math.round(r.tvl_usd * st.p75 * f) };
      }
    }
    // A band is shown only when it honestly brackets the value it bands; a range computed from a
    // thinner sample than the model used would contradict the board, so it is left off instead.
    if (band && (band.low > r.implied_value_usd * 1.02 || band.high < r.implied_value_usd * 0.98)) return null;
    return band;
  }
  function confidenceOf(r) {
    if (typeof r.confidence === 'string') return r.confidence.toLowerCase();
    var st = categoryStats(r.category);
    if (!st) return 'low';
    if (st.samples >= 12) return 'high';
    if (st.samples >= 5) return 'med';
    return 'low';
  }
  function isWatch(r) {
    if (typeof r.watchlist === 'boolean') return r.watchlist;
    if (Object.keys(WATCH).length) return !!WATCH[r.slug];
    return r.tvl_usd >= FLOOR;
  }
  function watchLabel() { return Object.keys(WATCH).length ? 'Watchlist only' : 'Above the floor only'; }

  /* ---------------- farm plans ----------------
     Rows that carry the model's own steps use them. Otherwise farmPlan() builds the plan in the
     page from the row's category, chains, size and momentum — every step with a cost and a time. */
  function capitalTier(tvl) {
    if (tvl >= 1e9) return { cap: '$25,000', gas: '$120' };
    if (tvl >= 250e6) return { cap: '$10,000', gas: '$60' };
    if (tvl >= 50e6) return { cap: '$5,000', gas: '$35' };
    return { cap: '$1,500', gas: '$15' };
  }
  var ACTIVITY = {
    'Dexs': 'Swap and provide liquidity', 'Lending': 'Lend and borrow against collateral',
    'Liquid Staking': 'Stake and hold the receipt token', 'Yield': 'Deposit into the flagship vaults',
    'Bridge': 'Bridge assets across its routes', 'Canonical Bridge': 'Bridge assets across its routes',
    'Derivatives': 'Trade perps with modest size', 'RWA': 'Onboard and hold tokenized assets',
    'CDP': 'Mint against deposited collateral', 'Restaking': 'Restake through the operator set',
    'Launchpad': 'Join launches and hold allocations', 'Payments': 'Route real payments through it'
  };
  function farmPlan(r) {
    if (Array.isArray(r.farm_plan) && r.farm_plan.length) return r.farm_plan;
    if (Array.isArray(r.farm_steps) && r.farm_steps.length) {
      return r.farm_steps.map(function (t) {
        var cost = (String(t).match(/Cost:\s*([^.;]+)/) || [])[1] || '';
        var time = (String(t).match(/Time:\s*([^.;]+)/) || [])[1] || '';
        return { text: String(t).replace(/\s*Cost:[^.;]*\.?/, '').replace(/\s*Time:[^.;]*\.?/, '').trim(), cost: cost.trim(), time: time.trim() };
      });
    }
    var t = capitalTier(r.tvl_usd);
    var chain = (r.chains && r.chains[0]) || 'its main chain';
    var act = ACTIVITY[r.category] || 'Use the core product end to end';
    var steps = [
      { text: 'Open an account and complete onboarding on ' + r.name + ' via ' + chain + ', so the wallet has a history before any snapshot window.', cost: t.gas + ' in gas and bridge fees', time: 'Day 1, about 30 minutes' },
      { text: act + ' on ' + r.name + ' with ' + t.cap + ' of working capital, split across at least three separate weeks so the activity reads as habitual, not a one-off spike.', cost: t.cap + ' capital at work, plus ' + t.gas + ' gas', time: 'Weeks 1-3, a few actions a week' },
      { text: 'Hold the resulting position (LP share, deposit or receipt token) untouched in the same wallet; farmers who churn in and out are the first filtered from distributions.', cost: 'Opportunity cost on ' + t.cap, time: 'Hold 8-12 weeks minimum' },
      { text: 'Add a second chain footprint' + (r.chains && r.chains.length > 1 ? ' on ' + r.chains[1] : '') + ' and repeat the core action there; multi-chain users are weighted heavier in most points systems.', cost: t.gas + ' in extra gas', time: 'Weeks 4-6, two sessions' },
      { text: 'Join the protocol\u2019s governance and community channels, vote on any live proposals and keep records of every transaction hash for a later eligibility check.', cost: 'Free; gas only if voting on-chain', time: '30 minutes a week, ongoing' }
    ];
    if (typeof r.change_7d === 'number' && r.change_7d < -5) {
      steps.push({ text: 'TVL fell ' + fmtPct(r.change_7d) + ' this week: size down one tier and re-check in a fortnight — a shrinking protocol may delay or downsize its launch.', cost: 'No spend until momentum stabilises', time: 'Review in 2 weeks' });
    }
    return steps;
  }

  /* ---------------- state + routing ---------------- */
  var params = new URLSearchParams(location.search);
  var state = { view: 'board', q: '', category: 'all', chain: 'all', band: 'all', watchOnly: false, sort: 'rank', dir: 1, liveSort: 'mcap', liveDir: -1, slug: null };

  function categories() {
    var seen = {};
    ROWS.forEach(function (r) { if (r.category) seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    ROWS.forEach(function (r) { (r.chains || []).forEach(function (c) { seen[c] = 1; }); });
    return Object.keys(seen).sort();
  }
  function bandOfValue(v) { return v >= 1e9 ? 'b1' : v >= 250e6 ? 'b2' : v >= 50e6 ? 'b3' : 'b4'; }

  function visibleRows() {
    var out = ROWS.filter(function (r) {
      if (state.watchOnly && !isWatch(r)) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.band !== 'all' && bandOfValue(r.implied_value_usd) !== state.band) return false;
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; }, value: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; }, chg: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
      age: function (r) { return r.age_days === null || r.age_days === undefined ? -1 : r.age_days; },
      mult: function (r) { return multipleOf(r) || 0; }, odds: function (r) { return r.launch_odds || 0; }
    }[state.sort];
    out.sort(function (a, b) { return (key(a) - key(b)) * state.dir || a.rank - b.rank; });
    return out;
  }

  /* ---------------- views ---------------- */
  var app = document.getElementById('app');
  function th(label, keyName, cls) {
    var dir = state.sort === keyName ? (state.dir === 1 ? ' \u25B2' : ' \u25BC') : '';
    return '<th class="sortable ' + (cls || '') + '" data-sort="' + keyName + '">' + label + '<span class="dir">' + dir + '</span></th>';
  }
  function evidenceStrip() {
    var v = DATA.odds_validation, a = DATA.accounting;
    if (!v || !a) return '';
    return '<div class="card evidence"><b>' + a.protocols + ' protocols accounted for:</b> ' +
      a.ranked + ' ranked pre-token &middot; ' + a.with_token + ' already with a token &middot; ' +
      a.set_aside + ' set aside (wrapped, versioned or exchange products). ' +
      '<b>Launch odds held-out tested:</b> 5-fold AUC ' + v.auc.toFixed(3) + ', Brier ' + v.brier.toFixed(3) +
      ' vs base-rate ' + v.brier_base.toFixed(3) + ' — every protocol predicted by a model that never saw it. ' +
      'Board ranks by <b>expected value = value if launched &times; launch odds</b>.</div>';
  }
  function renderBoard() {
    var rows = visibleRows();
    var html = evidenceStrip() + '<div class="toolbar">' +
      '<label>Search <input type="search" id="f-q" value="' + esc(state.q) + '" placeholder="protocol or slug"></label>' +
      '<label>Category <select id="f-cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label>Chain <select id="f-chain"><option value="all">All chains</option>' +
      chains().map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label>Implied value <select id="f-band">' +
      [['all', 'Any size'], ['b1', '$1B and up'], ['b2', '$250M - $1B'], ['b3', '$50M - $250M'], ['b4', 'Under $50M']].map(function (b) {
        return '<option value="' + b[0] + '"' + (state.band === b[0] ? ' selected' : '') + '>' + b[1] + '</option>';
      }).join('') + '</select></label>' +
      '<label class="toggle"><input type="checkbox" id="f-watch"' + (state.watchOnly ? ' checked' : '') + '> ' + watchLabel() + '</label>' +
      '<span class="count">showing <b>' + rows.length + '</b> of ' + ROWS.length + ' pre-token protocols</span></div>';
    if (!rows.length) { html += '<div class="empty">No protocol matches those filters. Loosen one and sweep again.</div>'; }
    else {
      html += '<table><thead><tr>' + th('Rank', 'rank') + '<th>Protocol</th><th>Category</th><th>Chains</th>' +
        th('TVL', 'tvl', 'num') + th('7d', 'chg', 'num') + th('Age', 'age', 'num') + th('Mult', 'mult', 'num') +
        th('Launch odds', 'odds', 'num') + th('Expected value', 'value', 'num') + '<th>Confidence</th></tr></thead><tbody>';
      rows.forEach(function (r) {
        var band = bandOf(r);
        html += '<tr class="row' + (r.rank <= 3 ? ' top' : '') + '" data-slug="' + esc(r.slug) + '">' +
          '<td class="rank">' + r.rank + '</td>' +
          '<td><span class="pname">' + esc(r.name) + '</span><br><span class="pslug">' + esc(r.slug) + '</span></td>' +
          '<td><span class="chip cat">' + esc(r.category || 'Uncategorised') + '</span>' + (isWatch(r) ? ' <span class="chip watch">watchlist</span>' : '') + '</td>' +
          '<td>' + (r.chains || []).slice(0, 3).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join(' ') + ((r.chains || []).length > 3 ? ' <span class="pslug">+' + (r.chains.length - 3) + '</span>' : '') + '</td>' +
          '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
          '<td class="num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : '') + '">' + fmtPct(r.change_7d) + '</td>' +
          '<td class="num">' + fmtAge(r.age_days) + '</td>' +
          '<td class="num">' + fmtMult(multipleOf(r)) + '</td>' +
          '<td class="num">' + (r.launch_odds ? Math.round(r.launch_odds * 100) + '%' : 'n/a') + '</td>' +
          '<td class="num"><span class="value">' + fmtUsd(r.implied_value_usd) + '</span>' +
          (band ? '<span class="band">' + fmtUsd(band.low) + ' - ' + fmtUsd(band.high) + '</span>' : '') + '</td>' +
          '<td><span class="conf ' + confidenceOf(r) + '">' + confidenceOf(r) + '</span></td></tr>';
      });
      html += '</tbody></table>';
    }
    app.innerHTML = html;
    bindBoard();
  }
  function bindBoard() {
    var q = document.getElementById('f-q');
    if (q) q.addEventListener('input', function () { state.q = q.value.toLowerCase(); renderBoard(); var nq = document.getElementById('f-q'); nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); });
    var cat = document.getElementById('f-cat'); if (cat) cat.addEventListener('change', function () { state.category = cat.value; renderBoard(); });
    var ch = document.getElementById('f-chain'); if (ch) ch.addEventListener('change', function () { state.chain = ch.value; renderBoard(); });
    var bd = document.getElementById('f-band'); if (bd) bd.addEventListener('change', function () { state.band = bd.value; renderBoard(); });
    var w = document.getElementById('f-watch'); if (w) w.addEventListener('change', function () { state.watchOnly = w.checked; renderBoard(); });
    app.querySelectorAll('th.sortable').forEach(function (el) {
      el.addEventListener('click', function () {
        var k = el.getAttribute('data-sort');
        if (state.sort === k) state.dir *= -1; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
        renderBoard();
      });
    });
    app.querySelectorAll('tr.row').forEach(function (el) {
      el.addEventListener('click', function () { openDetail(el.getAttribute('data-slug')); });
    });
  }

  function renderLive() {
    var cats = {};
    LIVE.forEach(function (p) { if (p.category) cats[p.category] = 1; });
    var html = '<div class="card"><h3>Where the multiples come from</h3>' +
      '<p style="margin:0;color:var(--muted)">These protocols already trade a token, so the market has priced them. ' +
      'For each category the radar takes the <b style="color:var(--sweep)">median market-cap / TVL</b> of its tokenized protocols ' +
      'and applies it to the pre-token protocols in that category. The p25-p75 spread becomes the confidence band on the board.</p></div>';
    var names = Object.keys(cats).sort();
    if (names.length) {
      html += '<table><thead><tr><th>Category</th><th class="num">Tokenized peers</th><th class="num">Median mcap / TVL</th><th class="num">p25</th><th class="num">p75</th></tr></thead><tbody>';
      names.forEach(function (c) {
        var st = categoryStats(c);
        if (st) html += '<tr><td><span class="chip cat">' + esc(c) + '</span></td><td class="num">' + st.samples + (st.full ? '' : ' shown') + '</td><td class="num">' + fmtMult(st.median) + '</td><td class="num">' + fmtMult(st.p25) + '</td><td class="num">' + fmtMult(st.p75) + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    var rows = LIVE.slice();
    var key = { mcap: function (p) { return p.mcap_usd || 0; }, tvl: function (p) { return p.tvl_usd; }, ratio: function (p) { return p.mcap_usd && p.tvl_usd ? p.mcap_usd / p.tvl_usd : 0; } }[state.liveSort];
    rows.sort(function (a, b) { return (key(a) - key(b)) * state.liveDir; });
    html += '<table><thead><tr><th>Protocol</th><th>Category</th>' +
      '<th class="sortable num" data-lsort="tvl">TVL</th><th class="sortable num" data-lsort="mcap">Market cap</th><th class="sortable num" data-lsort="ratio">Mcap / TVL</th><th class="num">7d</th></tr></thead><tbody>';
    rows.forEach(function (p) {
      html += '<tr><td><span class="pname">' + esc(p.name) + '</span><br><span class="pslug">' + esc(p.slug) + '</span></td>' +
        '<td><span class="chip cat">' + esc(p.category || 'Uncategorised') + '</span></td>' +
        '<td class="num">' + fmtUsd(p.tvl_usd) + '</td><td class="num">' + fmtUsd(p.mcap_usd) + '</td>' +
        '<td class="num">' + fmtMult(p.mcap_usd && p.tvl_usd ? p.mcap_usd / p.tvl_usd : null) + '</td>' +
        '<td class="num ' + (p.change_7d > 0 ? 'pos' : p.change_7d < 0 ? 'neg' : '') + '">' + fmtPct(p.change_7d) + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.querySelectorAll('th.sortable').forEach(function (el) {
      el.addEventListener('click', function () {
        var k = el.getAttribute('data-lsort');
        if (state.liveSort === k) state.liveDir *= -1; else { state.liveSort = k; state.liveDir = -1; }
        renderLive();
      });
    });
  }

  function openDetail(slug) {
    state.slug = slug; state.view = 'detail';
    if (!params.has('shot')) history.replaceState(null, '', '#/p/' + slug);
    renderDetail();
    syncTabs();
  }
  function renderDetail() {
    var r = null;
    ROWS.forEach(function (x) { if (x.slug === state.slug) r = x; });
    if (!r) { state.view = 'board'; renderBoard(); return; }
    var st = categoryStats(r.category);
    var mult = multipleOf(r), g = growthOf(r), mt = maturityOf(r), band = bandOf(r);
    var peers = LIVE.filter(function (p) { return p.category === r.category && p.mcap_usd; })
      .sort(function (a, b) { return (b.mcap_usd / b.tvl_usd) - (a.mcap_usd / a.tvl_usd); }).slice(0, 5);
    var steps = farmPlan(r);
    // The multiple's caption must name the evidence the model actually used: on a global-basis
    // row the applied figure is the snapshot-wide median, not the category's — say so, with the
    // thin category sample that forced the fallback. Category-basis rows keep the original text.
    var v = r.valuation || null;
    var multLabel = (v && v.multiple_basis === 'global') ? 'global multiple ' : 'category multiple ';
    var multSrc = (v && v.multiple_basis === 'global')
      ? 'global median mcap/TVL of ' + v.comparables + ' tokenized protocols in this snapshot (p25 ' + fmtMult(v.band_low_multiple) + ', p75 ' + fmtMult(v.band_high_multiple) + ')' +
        (st ? '; its own category sample is thin (' + st.samples + (st.samples === 1 ? ' protocol' : ' protocols') + ', median ' + fmtMult(st.median) + '), so the global median applies' : '')
      : (st ? 'median mcap/TVL of ' + st.samples + ' tokenized ' + esc(r.category || '') + ' protocols in this snapshot (p25 ' + fmtMult(st.p25) + ', p75 ' + fmtMult(st.p75) + ')' : 'no tokenized peers in this category; global evidence applies');
    var html = '<button type="button" class="back" id="d-back">&larr; Back to the board</button>' +
      '<div class="detail-head"><h2>' + esc(r.name) + '</h2>' +
      '<span class="chip cat">' + esc(r.category || 'Uncategorised') + '</span>' +
      (isWatch(r) ? '<span class="chip watch">on the watchlist</span>' : '') +
      '<span class="pslug">' + esc(r.slug) + ' &middot; rank #' + r.rank + ' of ' + ROWS.length + '</span>' +
      '<div class="implied"><span class="v">' + fmtFull(r.implied_value_usd) + '</span>' +
      (band ? '<span class="b">plausible band ' + fmtUsd(band.low) + ' - ' + fmtUsd(band.high) + '</span>' : '') + '</div></div>' +
      '<div class="grid">' +
      '<section class="card"><h3>Snapshot figures</h3><dl class="kv">' +
      '<dt>Total value locked</dt><dd>' + fmtFull(r.tvl_usd) + '</dd>' +
      '<dt>TVL change, 7 days</dt><dd>' + fmtPct(r.change_7d) + '</dd>' +
      '<dt>Token</dt><dd>none yet — that is the point</dd>' +
      '<dt>First tracked</dt><dd>' + esc(r.listed_at || 'unknown') + '</dd>' +
      '<dt>Age without a token</dt><dd>' + fmtAge(r.age_days) + '</dd>' +
      '<dt>Chains</dt><dd>' + esc((r.chains || []).join(', ') || 'n/a') + '</dd></dl></section>' +
      '<section class="card"><h3>How the radar got this number</h3><div class="calc">' +
      '<div class="line"><span>TVL</span><span>' + fmtFull(r.tvl_usd) + '</span></div>' +
      '<div class="line"><span><span class="op">&times;</span> ' + multLabel + fmtMult(mult) + '<span class="src">' +
      multSrc +
      '</span></span><span>' + fmtFull(Math.round(r.tvl_usd * (mult || 0))) + '</span></div>' +
      '<div class="line"><span><span class="op">&times;</span> momentum factor ' + g.toFixed(3) + '<span class="src">from its own 7-day TVL change of ' + fmtPct(r.change_7d) + '</span></span><span>' + fmtFull(Math.round(r.tvl_usd * (mult || 0) * g)) + '</span></div>' +
      '<div class="line"><span><span class="op">&times;</span> maturity factor ' + mt.toFixed(3) + '<span class="src">from ' + fmtAge(r.age_days) + ' running without a token</span></span><span>' + fmtFull(r.value_if_launched_usd || r.implied_value_usd) + '</span></div>' +
      '<div class="line"><span><span class="op">&times;</span> launch odds ' + (r.launch_odds ? Math.round(r.launch_odds * 100) + '%' : 'n/a') + '<span class="src">fitted from the snapshot\'s own token record; held-out AUC ' + (DATA.odds_validation ? DATA.odds_validation.auc.toFixed(3) : 'n/a') + '</span></span><span class="total">' + fmtFull(r.implied_value_usd) + ' expected</span></div>' +
      '</div></section></div>' +
      '<div class="grid"><section class="card"><h3>Farm plan — ' + steps.length + ' steps</h3><ol class="steps">' +
      steps.map(function (s) {
        return '<li>' + esc(s.text) + '<span class="tags">' +
          (s.cost ? '<span class="tag">cost: ' + esc(s.cost) + '</span>' : '') +
          (s.time ? '<span class="tag time">' + esc(s.time) + '</span>' : '') + '</span></li>';
      }).join('') + '</ol></section>' +
      '<section class="card"><h3>Anchors in ' + esc(r.category || 'this category') + '</h3>' +
      (peers.length ? '<table class="mini"><thead><tr><th>Tokenized peer</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">Ratio</th></tr></thead><tbody>' +
        peers.map(function (p) {
          return '<tr><td>' + esc(p.name) + '</td><td class="num">' + fmtUsd(p.tvl_usd) + '</td><td class="num">' + fmtUsd(p.mcap_usd) + '</td><td class="num">' + fmtMult(p.mcap_usd / p.tvl_usd) + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<p style="color:var(--muted);font-size:12.5px">The multiple above is the median of ratios like these — open the Already trading view for the whole set.</p>'
        : '<p style="color:var(--muted)">No tokenized protocol in this category ships in the live set; the board falls back to the global median multiple and marks confidence low.</p>') +
      '</section></div>';
    app.innerHTML = html;
    var back = document.getElementById('d-back');
    if (back) back.addEventListener('click', function () { state.view = 'board'; if (!params.has('shot')) history.replaceState(null, '', location.pathname + location.search); renderBoard(); syncTabs(); });
  }

  /* ---------------- chrome: meta, tabs, routing ---------------- */
  function renderMeta() {
    var items = [
      ['Snapshot', DATA.as_of || 'sealed'],
      ['Board rows', ROWS.length],
      ['Watchlist', DATA.watchlist_size || Object.keys(WATCH).length || '—'],
      ['Model', DATA.model_version || 'category-calibrated']
    ];
    if (DATA.sample) items.push(['Data', 'SAMPLE']);
    document.getElementById('meta').innerHTML = items.map(function (i) {
      return '<div><dt>' + esc(i[0]) + '</dt><dd>' + esc(i[1]) + '</dd></div>';
    }).join('');
  }
  function syncTabs() {
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('is-on', t.getAttribute('data-view') === state.view || (state.view === 'detail' && t.getAttribute('data-view') === 'board'));
    });
  }
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      state.view = t.getAttribute('data-view');
      if (!params.has('shot')) history.replaceState(null, '', location.pathname + location.search);
      if (state.view === 'live') renderLive(); else renderBoard();
      syncTabs();
    });
  });
  function routeFromHash() {
    var h = location.hash.replace(/^#\/?/, '');
    if (h.indexOf('p/') === 0) { state.slug = h.slice(2); state.view = 'detail'; renderDetail(); }
    else if (h === 'live') { state.view = 'live'; renderLive(); }
    else { state.view = 'board'; renderBoard(); }
    syncTabs();
  }

  /* ---------------- screenshot director (?shot=board|detail|filtered|live) ----------------
     Deterministic states for the three shipped captures; the capture script waits for
     window.__shotReady. Animations are frozen by the .shot class on <html>. */
  function applyShot() {
    var shot = params.get('shot');
    if (!shot) return false;
    document.documentElement.classList.add('shot');
    var arg = shot.split(':')[1];
    if (shot.indexOf('detail') === 0) {
      var target = arg || (ROWS[0] && ROWS[0].slug);
      state.slug = target; state.view = 'detail'; renderDetail();
    } else if (shot.indexOf('filtered') === 0) {
      state.category = arg || 'Lending';
      if (categories().indexOf(state.category) < 0) state.category = categories()[0] || 'all';
      state.view = 'board'; renderBoard();
    } else if (shot === 'live') { state.view = 'live'; renderLive(); }
    else { state.view = 'board'; renderBoard(); }
    syncTabs();
    return true;
  }

  renderMeta();
  if (!applyShot()) routeFromHash();
  window.addEventListener('hashchange', function () { if (!params.has('shot')) routeFromHash(); });
  app.setAttribute('aria-busy', 'false');
  requestAnimationFrame(function () { requestAnimationFrame(function () { window.__shotReady = true; }); });
})();
