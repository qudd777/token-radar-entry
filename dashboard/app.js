// Token Radar dashboard. Reads window.RADAR (data.js, written by main.ts from the same board as
// board.json) and renders: a ranked pre-token board, a live-token comparison set aside from it,
// the peer-multiple model that priced every row, and a costed farm plan per protocol.
// No network, no framework: every byte shown is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', tier: 'all', watchOnly: false,
                tab: 'pre-token', sort: 'implied', dir: -1, selected: null, showAll: false };

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    return days >= 365 ? (days / 365).toFixed(1) + 'y' : Math.max(0, Math.round(days)) + 'd';
  }
  // The page recomputes every row from the model's own inputs and checks it against board.json:
  // implied = TVL x peer multiple x growth x maturity x breadth, one function for all rows.
  function impliedOf(r) {
    return Math.max(1, Math.round(r.tvl_usd * r.peer_multiple * r.growth_multiplier *
                                  r.maturity_multiplier * r.breadth_multiplier));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // --- Farm plans: the same derivation main.ts writes into board.json. Category picks the two
  // qualifying actions, the cheapest chain the protocol runs on sets gas, TVL sets capital,
  // age and momentum set the hold. No protocol name is special-cased. ---
  var LOW_GAS = { Solana: 1, Base: 1, Arbitrum: 1, Optimism: 1, Polygon: 1, Binance: 1, Avalanche: 1,
    Berachain: 1, Unichain: 1, Monad: 1, 'Hyperliquid L1': 1, Plasma: 1, Sonic: 1, Sei: 1, Tron: 1,
    Stellar: 1, Flare: 1, Ink: 1, 'Robinhood Chain': 1, Pharos: 1, Bittensor: 1 };
  var HIGH_GAS = { Ethereum: 1, Bitcoin: 1 };
  function gasOf(chain) {
    if (LOW_GAS[chain]) return { label: 'under $1 a transaction', perTx: 1 };
    if (HIGH_GAS[chain]) return { label: '$8-25 a transaction at typical gas', perTx: 15 };
    return { label: '$1-5 a transaction', perTx: 3 };
  }
  function farmChain(p) {
    if (!p.chains || !p.chains.length) return 'its main chain';
    return p.chains.slice().sort(function (a, b) { return gasOf(a).perTx - gasOf(b).perTx; })[0];
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 1e9) return 250;
    if (p.tvl_usd >= 250e6) return 150;
    if (p.tvl_usd >= 50e6) return 100;
    if (p.tvl_usd >= 10e6) return 60;
    return 40;
  }
  function holdDaysFor(p) {
    var age = p.age_days;
    var hold = (age === null || age === undefined) ? 45 : age < 180 ? 75 : age < 365 ? 60 : 45;
    if ((p.change_7d || 0) > 10) hold += 30;
    return hold;
  }
  function actionsFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase(), n = p.name;
    var micro = Math.max(10, Math.round(capital / 5));
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0)
      return ['Deposit $' + capital + ' of USDC into ' + n + "'s largest vault on " + chain + ' and keep the vault shares in the wallet.',
              'Add a second $' + micro + ' deposit into a different ' + n + ' vault or strategy so the wallet shows breadth, not one position.'];
    if (c.indexOf('lend') >= 0 || c.indexOf('collateral') >= 0)
      return ['Supply $' + capital + ' of USDC to ' + n + ' on ' + chain + ' and leave it earning; do not withdraw between snapshots.',
              'Borrow about $' + micro + ' against the supply for at least a week, then repay, so both sides of the market see the wallet.'];
    if (c.indexOf('cdp') >= 0 || c.indexOf('stable') >= 0)
      return ['Open a position on ' + n + ' on ' + chain + ' with $' + capital + ' of collateral and mint or hold its stable asset.',
              'Swap $' + micro + ' of the minted asset in ' + n + "'s own pools and hold the remainder instead of selling it all."];
    if (c.indexOf('dex') >= 0)
      return ['Provide $' + capital + ' of liquidity to ' + n + "'s deepest pool on " + chain + ", split across the pair's two assets.",
              'Make two $' + micro + ' swaps through ' + n + ' on different days so the wallet is a trader as well as an LP.'];
    if (c.indexOf('yield') >= 0 || c.indexOf('basis') >= 0 || c.indexOf('leveraged') >= 0)
      return ['Deposit $' + capital + ' into ' + n + "'s main yield strategy on " + chain + ' and keep the receipt token.',
              'Compound or re-deposit the first $' + micro + ' of yield instead of claiming it out, deepening the position.'];
    if (c.indexOf('rwa') >= 0)
      return ['Mint or buy $' + capital + ' of ' + n + "'s yield asset on " + chain + ' and hold it in the farming wallet.',
              'Add $' + micro + ' a week later; RWA allowlists and points usually reward holding duration over size.'];
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0)
      return ['Deposit $' + capital + ' of USDC as margin on ' + n + ' and open one small, hedged position you can hold safely.',
              'Trade about $' + micro * 4 + ' of notional volume across three separate days; volume, not one big trade, is what gets counted.'];
    if (c.indexOf('prediction') >= 0)
      return ['Fund the wallet with $' + capital + ' and take positions in two different ' + n + ' markets, sized to hold to resolution.',
              'Add a $' + micro + ' position in a third market a week later so activity spans more than one snapshot.'];
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0)
      return ['Stake $' + capital + " of the chain's staking asset through " + n + ' on ' + chain + ' and keep the liquid receipt.',
              'Use $' + micro + ' of the receipt in one partner protocol ' + n + ' lists, if it names any; composability is usually scored.'];
    if (c.indexOf('bridge') >= 0)
      return ['Bridge $' + capital + ' of USDC through ' + n + ' to ' + chain + ' and use the bridged funds in an app there.',
              'Bridge $' + micro + ' back a week later; round trips on separate days read as real usage, not one hop.'];
    if (c.indexOf('insurance') >= 0)
      return ['Buy $' + capital + ' of cover from ' + n + ' on ' + chain + ' for a position you actually hold, and keep the policy.',
              'Renew or extend the policy once for about $' + micro + ' so coverage spans two snapshot windows.'];
    if (c.indexOf('privacy') >= 0)
      return ['Shield $' + capital + ' through ' + n + ' on ' + chain + ' and make one private transfer to a second wallet you control.',
              'Unshield $' + micro + ' a week later, leaving the rest shielded; duration inside the pool is the signal.'];
    if (c.indexOf('launchpad') >= 0 || c.indexOf('indexes') >= 0)
      return ['Commit $' + capital + ' through ' + n + ' on ' + chain + ' to its current offering or index product and hold the allocation.',
              'Join the next $' + micro + ' offering or rebalance when it opens, so the wallet appears in two rounds.'];
    return ['Deposit $' + capital + ' of USDC into ' + n + ' on ' + chain + ' through its own app and keep the position open.',
            'Make a second, different $' + micro + ' action in the app a week later (swap, stake or vote, whichever it offers).'];
  }
  function farmSteps(p) {
    var chain = farmChain(p), gas = gasOf(chain), capital = capitalFor(p), hold = holdDaysFor(p);
    var weeks = Math.ceil(hold / 7), acts = actionsFor(p, capital, chain);
    var micro = Math.max(10, Math.round(capital / 5)), weeklyGas = gas.perTx * weeks;
    var shrinking = (p.change_7d || 0) < -15;
    return [
      { text: 'Use a fresh wallet on ' + chain + ' (the cheapest chain ' + p.name + ' runs on, ' + gas.label + '); fund it with the $' + capital + ' position plus a gas buffer, and verify every contract address from the protocol\'s official docs before signing.',
        cost: '$' + (capital + gas.perTx * 4) + ' funded, seed phrase kept offline', time: '10 minutes' },
      { text: acts[0], cost: '$' + capital + ' of capital plus about $' + gas.perTx + ' of gas', time: '15 minutes to set up' },
      { text: acts[1], cost: 'about $' + micro + ' more capital and $' + gas.perTx + ' of gas', time: '10 minutes, a few days after step 2' },
      { text: 'Stay active for ' + hold + ' days: one qualifying action a week for ' + weeks + ' weeks (top up $10, swap, vote or compound), each on a different day, so the wallet survives any single-snapshot filter.',
        cost: 'about $' + weeklyGas + ' of gas in total on ' + chain, time: '10 minutes a week' },
      { text: 'Check ' + p.name + "'s own site and docs for a points, rewards or eligibility page; register the wallet there if one exists, and screenshot balances monthly. Never pay a fee to claim anything.",
        cost: 'nothing to check or register', time: '10 minutes, then 5 minutes a month' },
      { text: shrinking
          ? 'TVL fell ' + Math.abs(p.change_7d).toFixed(1) + '% in seven days, so review weekly: if it falls another 20% or withdrawals slow, exit to USDC and keep the gas reserve for the exit transaction.'
          : 'Review monthly: if TVL falls more than 25% from here or withdrawals slow, exit to USDC; keep enough gas in the wallet for one exit transaction at all times.',
        cost: 'about $' + gas.perTx + ' of gas if you exit', time: '5 minutes a week' },
      { text: 'Log the wallet, dates, amounts and transaction hashes; after ' + hold + ' days keep one small transaction a month until any token announcement, then claim only from links the protocol itself publishes. Total budget about $' + (capital + micro + weeklyGas + gas.perTx * 3) + '.',
        cost: 'nothing but the log', time: '5 minutes, then 5 minutes a month' }
    ];
  }

  // --- state in the hash, so a view (board / detail / filtered) is a shareable link ---
  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tier')) state.tier = params.get('tier');
    if (params.get('watch')) state.watchOnly = true;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tier !== 'all') params.set('tier', state.tier);
    if (state.watchOnly) params.set('watch', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort;
    function val(r) {
      if (key === 'name') return r.name.toLowerCase();
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'growth') return r.change_7d === null ? -Infinity : r.change_7d;
      if (key === 'age') return r.age_days === null ? -Infinity : r.age_days;
      if (key === 'confidence') return r.confidence;
      return r.implied_value_usd;
    }
    return list.slice().sort(function (a, b) {
      var av = val(a), bv = val(b);
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.rank - b.rank;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark', 'aria-hidden': 'true' }),
        el('div', null, el('div', { class: 'brand-name', text: 'Token Radar' }),
          el('div', { class: 'brand-tag', text: 'Pre-token protocols, priced by their live peers' }))),
      el('div', { class: 'top-meta' },
        el('span', { class: 'chip' }, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', { class: 'chip' }, 'Source ', el('b', { text: 'DefiLlama index' })),
        el('span', { class: 'chip' }, 'Model ', el('b', { text: DATA.model_version })),
        el('span', { class: 'chip' }, 'Peers ', el('b', { text: DATA.peer_count + ' live-token' }))));
  }

  function lede() {
    var top = DATA.rows[0];
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', null, DATA.watchlist_size + ' watchlist protocols, ', el('span', { class: 'hl', text: 'ranked by implied value' })),
        el('p', { text: 'Every protocol with at least ' + fmtUsd(DATA.floor_usd) + ' of TVL and no token on record is on the board (★), ' +
          'plus all ' + DATA.early_size + ' rankable pre-token protocols below that floor. Implied value is calibrated on the ' +
          DATA.peer_count + ' protocols whose token already trades, so the board separates what is still to come from what already ' +
          'trades. It is a model, not a promise: no row predicts a launch.' })),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }),
          el('b', null, DATA.watchlist_size + ' ', el('small', { text: '/ ' + DATA.watchlist_size }))),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows ranked' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Global peer median mcap/TVL' }),
          el('b', { text: 'x' + DATA.global_peer_median.toFixed(3) })),
        el('div', { class: 'fact' }, el('span', { text: 'Strongest signal' }),
          el('b', { text: fmtUsd(top.implied_value_usd) }))));
  }

  function spotlight() {
    return el('section', { class: 'spot', 'aria-label': 'Top three signals' },
      DATA.rows.slice(0, 3).map(function (r) {
        return el('button', { class: 'spot-card', type: 'button', onclick: function () { openDetail(r.slug); } },
          el('div', { class: 'spot-rank', text: 'Rank ' + r.rank + ' · Tier ' + r.tier + (r.watchlist ? ' · ★ watchlist' : ' · early') }),
          el('div', { class: 'spot-name', text: r.name }),
          el('div', { class: 'spot-meta', text: (r.category || 'Other') + ' · ' + (r.chains || []).slice(0, 3).join(', ') }),
          el('div', { class: 'spot-value num', text: fmtUsd(r.implied_value_usd) }),
          el('div', { class: 'spot-why', text: fmtUsd(r.tvl_usd) + ' TVL x peer x' + r.peer_multiple.toFixed(3) +
            ' (' + (r.peer_count ? r.peer_count + ' live peers' : 'global median') + '), ' + fmtPct(r.change_7d) +
            ' in 7d, ' + fmtAge(r.age_days) + ' with no token. Open the farm plan.' }));
      }));
  }

  function selectField(id, label, values, current, onchange) {
    var sel = el('select', { id: id, 'aria-label': label },
      values.map(function (v) {
        return el('option', { value: v[0], text: v[1], selected: v[0] === current ? 'selected' : null });
      }));
    sel.addEventListener('change', function () { onchange(sel.value); });
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), sel);
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chainCount = {};
    DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chainCount[c] = (chainCount[c] || 0) + 1; }); });
    var chains = Object.keys(chainCount).sort(function (a, b) { return chainCount[b] - chainCount[a]; }).slice(0, 18);
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain',
                               value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () {
      state.q = search.value; state.showAll = false; writeHash(); render(true);
    });
    var watch = el('input', { type: 'checkbox', id: 'watch' });
    watch.checked = state.watchOnly;
    watch.addEventListener('change', function () { state.watchOnly = watch.checked; writeHash(); render(); });
    var shown = state.tab === 'pre-token' ? filtered().length : DATA.live.length;
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      selectField('category', 'Category', [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; })),
        state.category, function (v) { state.category = v; state.showAll = false; writeHash(); render(); }),
      selectField('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })),
        state.chain, function (v) { state.chain = v; state.showAll = false; writeHash(); render(); }),
      selectField('tier', 'Tier', [['all', 'All tiers'], ['S', 'S · top 10'], ['A', 'A · 11-40'], ['B', 'B · 41-110'], ['C', 'C · 111+']],
        state.tier, function (v) { state.tier = v; state.showAll = false; writeHash(); render(); }),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Token status' }),
        el('div', { class: 'tabs' },
          el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token',
            onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } }),
          el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Already trades',
            onclick: function () { state.tab = 'live'; writeHash(); render(); } }))),
      el('label', { class: 'toggle', for: 'watch' }, watch, '★ watchlist only'),
      el('span', { class: 'count' }, el('b', { text: String(shown) }),
        state.tab === 'pre-token' ? ' of ' + DATA.board_size + ' rows shown' : ' live-token protocols, set aside'));
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () {
          if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
          render();
        } }, label + (state.sort === key ? (state.dir < 0 ? ' ▾' : ' ▴') : '')));
  }

  function boardTable() {
    var list = sorted(filtered());
    if (!list.length) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { class: 'sub', text: 'Clear the search or widen the filters to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () {
          state.q = ''; state.category = 'all'; state.chain = 'all'; state.tier = 'all'; state.watchOnly = false;
          writeHash(); render();
        } })));
    }
    var visible = state.showAll ? list : list.slice(0, 60);
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    visible.forEach(function (r) {
      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          r.watchlist ? el('span', { class: 'star', title: 'On the watchlist', text: ' ★' }) : null,
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' +
            ((r.chains || []).slice(0, 2).join(', ') || 'unnamed chain') +
            ((r.chains || []).length > 2 ? ' +' + (r.chains.length - 2) : '') }))),
        el('td', null, el('span', { class: 'tier tier-' + r.tier, text: r.tier })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: 'x' + r.peer_multiple.toFixed(3) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' },
            el('i', { style: 'width:' + Math.max(2, Math.round(r.implied_value_usd / max * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }))),
        el('td', { class: 'conf num', text: r.confidence + '/100' }),
        el('td', null, el('span', { class: 'status', text: 'no token yet' }))));
    });
    var panel = el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { text: 'Pre-token protocols ranked by implied value. ★ = watchlist (TVL at or above ' +
          fmtUsd(DATA.floor_usd) + ', no token on record). Select a row for its model breakdown and farm plan.' }),
        el('thead', null, el('tr', null,
          sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'), el('th', { scope: 'col', text: 'Tier' }),
          sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('age', 'Age, no token'),
          el('th', { scope: 'col', text: 'Peer x' }), sortHeader('implied', 'Implied value'),
          sortHeader('confidence', 'Evidence'), el('th', { scope: 'col', text: 'Token' }))),
        tbody)));
    if (!state.showAll && list.length > visible.length) {
      panel.appendChild(el('div', { class: 'empty', style: 'padding:18px' },
        el('button', { class: 'button', type: 'button',
          text: 'Show all ' + list.length + ' rows (showing ' + visible.length + ')',
          onclick: function () { state.showAll = true; render(); } })));
    }
    return panel;
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'status live', text: 'already trades' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + ((r.chains || []).slice(0, 2).join(', ') || 'unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_tvl === null ? 'n/a' : 'x' + r.mcap_tvl.toFixed(3) })));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { text: 'Set aside on purpose: these tokens already trade, so market cap is a fact, not a model. ' +
          'Their mcap/TVL ratios are the peer set that calibrates every pre-token row.' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }),
          el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }),
          el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
        tbody)));
  }

  function modelPanel() {
    var m = DATA.model;
    var multBody = el('tbody');
    DATA.category_multiples.slice(0, 10).forEach(function (c) {
      multBody.appendChild(el('tr', null,
        el('td', { text: c.category }), el('td', { class: 'num', text: String(c.peers) }),
        el('td', { class: 'num', text: 'x' + c.median.toFixed(3) }),
        el('td', { class: 'num', text: 'x' + c.multiple.toFixed(3) })));
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'One function of the snapshot figures scores every row. No name is special-cased, ' +
        'no row is hand-picked, and this page recomputes each row and checks it against board.json.' }),
      el('div', { class: 'formula', text: 'implied = round( tvl_usd × peer_multiple × exp(' + m.growth_weight +
        '·tanh(change_7d/' + m.growth_scale_pct + ')) × (' + m.maturity_floor + ' + ' + m.maturity_range +
        '·(1−e^(−age/' + m.maturity_tau_days + '))) × breadth )' }),
      el('div', { class: 'factors' },
        el('div', { class: 'factor' }, el('b', { text: 'Peer multiple' }),
          el('p', { text: 'Median mcap/TVL of live-token protocols in the same category (TVL ≥ ' + fmtUsd(m.peer_min_tvl_usd) +
            '), shrunk toward the global median x' + DATA.global_peer_median.toFixed(3) + ' by sample size, clamped to x' +
            m.multiple_floor + '–x' + m.multiple_cap + '. No live peers: the global median.' })),
        el('div', { class: 'factor' }, el('b', { text: 'Growth, damped' }),
          el('p', { text: 'Seven-day TVL momentum through a tanh: a violent week moves value at most ±35%, ' +
            'so one spike cannot outrank a year of record.' })),
        el('div', { class: 'factor' }, el('b', { text: 'Maturity without a token' }),
          el('p', { text: 'Age since first listing, saturating over about ' + m.maturity_tau_days + ' days. ' +
            'Surviving longer with no token is evidence; unknown age counts as ' + m.unknown_age_days + ' days.' })),
        el('div', { class: 'factor' }, el('b', { text: 'Breadth + evidence' }),
          el('p', { text: 'Chain count adds up to +12% for distribution surface. The Evidence score (0–100) ' +
            'says how much of the record the model could see: age, growth, category, chains, scale.' }))),
      el('h3', { text: 'Category peer multiples actually used' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Live peers' }),
          el('th', { scope: 'col', text: 'Median mcap/TVL' }), el('th', { scope: 'col', text: 'Multiple used' }))),
        multBody)),
      el('p', { class: 'sub', text: 'Tiers are rank bands: S = top 10, A = 11–40, B = 41–110, C = the rest. ' +
        'A protocol "records no token" in this snapshot; that is DefiLlama\'s record, not proof none exists. ' +
        'Farm plans budget real capital and gas, but points and eligibility are each protocol\'s own rules: ' +
        'check them before depositing, and never pay to claim.' }));
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function openDetail(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var check = impliedOf(r);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('div', { class: 'kicker', text: 'Rank ' + r.rank + ' of ' + DATA.board_size + ' · Tier ' + r.tier +
          (r.watchlist ? ' · ★ watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-title', text: r.name }),
        el('p', { class: 'sub', text: (r.category || 'Other') + ' · ' + ((r.chains || []).join(', ') || 'unnamed chain') +
          ' · records no token in the ' + DATA.as_of + ' snapshot' })),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close ✕',
        onclick: function () { dialog.close(); } })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value, factor by factor' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(r.tvl_usd) })),
        el('div', null, el('span', { text: 'Peer multiple' }), el('b', { class: 'num', text: 'x' + r.peer_multiple.toFixed(3) })),
        el('div', null, el('span', { text: 'Growth ' + fmtPct(r.change_7d) + ' / 7d' }),
          el('b', { class: 'num', text: 'x' + r.growth_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Maturity ' + fmtAge(r.age_days) }),
          el('b', { class: 'num', text: 'x' + r.maturity_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Breadth ' + (r.chains || []).length + ' chains' }),
          el('b', { class: 'num', text: 'x' + r.breadth_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Evidence score' }), el('b', { class: 'num', text: r.confidence + '/100' })),
        el('div', null, el('span', { text: 'Peer set' }),
          el('b', { class: 'num', text: r.peer_count ? r.peer_count + ' live, med x' + r.peer_median_raw.toFixed(3) : 'global median' })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }),
          el('b', { class: 'num', text: fmtUsd(r.implied_value_usd) }))),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ' recomputed on this page: ' + fmtUsd(check) +
        (check === r.implied_value_usd ? ' — the same number board.json carries.' : ' — differs from the board; data would be stale.') +
        ' An estimate of what a token could be worth if the record stayed as it is, never a launch prediction.' })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — 7 steps, costed' }),
      el('ol', { class: 'steps' }, farmSteps(r).map(function (s) {
        return el('li', null, el('div', null,
          el('span', { class: 'act', text: s.text }),
          el('span', { class: 'cost' }, el('b', { text: 'Cost: ' }), s.cost + ' · ', el('b', { text: 'Time: ' }), s.time)));
      }))));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render(keepFocus) {
    var activeId = keepFocus && document.activeElement ? document.activeElement.id : null;
    var selStart = null;
    if (activeId === 'q') selStart = document.activeElement.selectionStart;
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    var unfiltered = !state.q && state.category === 'all' && state.chain === 'all' && state.tier === 'all' && !state.watchOnly;
    if (state.tab === 'pre-token' && unfiltered) shell.appendChild(spotlight());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(el('p', { class: 'foot', text: 'Token Radar · snapshot ' + DATA.as_of +
      ' · implied values are this entry\'s own model claim, calibrated on live-token peers in the same snapshot. ' +
      'Farming risks real capital: verify contracts and eligibility rules with each protocol before depositing.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (activeId) {
      var again = document.getElementById(activeId);
      if (again) { again.focus(); if (selStart !== null && again.setSelectionRange) again.setSelectionRange(selStart, selStart); }
    }
    if (state.selected && !dialog.open) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
