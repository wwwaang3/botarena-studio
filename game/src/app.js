/**
 * BotArena UI application controller.
 * Connects all five functional screens directly to the deterministic sealed-bid duel engine.
 */

import {
  ARENA_RULES,
  normalizeSeed,
  runDuel,
  runRoundRobin,
  compareBotVersions,
  exportDuelJson,
  importDuelJson,
} from './engine.js';
import {
  BUILT_IN_BOTS,
  ALL_BOTS,
  BOT_INTERFACE_SPEC,
  BOT_TEMPLATE_SOURCE,
  DEFAULT_CUSTOM_PARAMS,
  LEADERBOARD_SEED_PACKS,
  VERSION_PAIR_DEFAULTS,
  createParameterizedBot,
  findBotById,
} from './bots.js';
import {
  renderCapacityTank,
  renderBidScaleBar,
  renderScoreChart,
  renderOrderTape,
  renderCompareChart,
} from './charts.js';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

const VALID_SCREENS = ['arena', 'replay', 'leaderboard', 'compare', 'developer'];

function parseInitialParams() {
  const qs = new URLSearchParams(window.location.search);
  const rawScreen = (qs.get('screen') || 'arena').toLowerCase();
  const screen = VALID_SCREENS.includes(rawScreen) ? rawScreen : 'arena';
  const seed = normalizeSeed(qs.get('seed') ?? 19);
  const leg = qs.get('leg') === '2' ? 2 : 1;
  const orderNum = Number(qs.get('order') ?? 19);
  const orderIndex = Number.isInteger(orderNum) ? Math.max(0, Math.min(29, orderNum - 1)) : 18;
  const botAId = qs.get('a') || 'taktik';
  const botBId = qs.get('b') || 'kestrel';
  const seedPack = LEADERBOARD_SEED_PACKS[qs.get('pack')] ? qs.get('pack') : 'standard';
  const diffFilter = ['all', 'flips', 'gains', 'losses'].includes(qs.get('filter')) ? qs.get('filter') : 'flips';
  return { screen, seed, leg, orderIndex, botAId, botBId, seedPack, diffFilter };
}

export function createBotArenaApp(rootEl) {
  const init = parseInitialParams();
  let customParams = { ...DEFAULT_CUSTOM_PARAMS };
  let customBot = createParameterizedBot(customParams);

  const state = {
    screen: init.screen,
    botAId: init.botAId,
    botBId: init.botBId,
    seed: init.seed,
    leg: init.leg,
    orderIndex: init.orderIndex,
    playing: false,
    speed: 2,
    timerId: null,
    duel: null,
    importedMode: false,
    seedPack: init.seedPack,
    compareXId: VERSION_PAIR_DEFAULTS.botXId,
    compareYId: VERSION_PAIR_DEFAULTS.botYId,
    compareOpponents: [...VERSION_PAIR_DEFAULTS.opponentIds],
    compareSeeds: [...VERSION_PAIR_DEFAULTS.seeds],
    diffFilter: init.diffFilter,
    jsonBuffer: '',
    jsonStatus: null,
  };

  function getExtraBots() {
    return [customBot];
  }

  function getAllSelectableBots() {
    return [...ALL_BOTS, customBot];
  }

  function rebuildDuel(resetCursor = false) {
    const botA = findBotById(state.botAId, getExtraBots());
    const botB = findBotById(state.botBId, getExtraBots());
    state.duel = runDuel(botA, botB, state.seed);
    state.importedMode = false;
    state.jsonBuffer = exportDuelJson(state.duel);
    if (resetCursor) {
      state.leg = 1;
      state.orderIndex = 0;
    }
  }

  function stopPlayback() {
    state.playing = false;
    if (state.timerId !== null) {
      window.clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function startPlayback() {
    stopPlayback();
    state.playing = true;
    const ms = Math.max(120, Math.round(900 / state.speed));
    state.timerId = window.setInterval(() => {
      if (state.orderIndex < ARENA_RULES.ordersPerLeg - 1) {
        state.orderIndex++;
      } else if (state.leg === 1) {
        state.leg = 2;
        state.orderIndex = 0;
      } else {
        stopPlayback();
      }
      render();
    }, ms);
  }

  function stepOrder(delta) {
    stopPlayback();
    const globalIdx = (state.leg - 1) * ARENA_RULES.ordersPerLeg + state.orderIndex + delta;
    const clamped = Math.max(0, Math.min(ARENA_RULES.ordersPerLeg * 2 - 1, globalIdx));
    state.leg = clamped < ARENA_RULES.ordersPerLeg ? 1 : 2;
    state.orderIndex = clamped % ARENA_RULES.ordersPerLeg;
    render();
  }

  function getActiveLegObj() {
    return state.leg === 1 ? state.duel.leg1 : state.duel.leg2;
  }

  function getActiveRecord() {
    return getActiveLegObj().records[state.orderIndex];
  }

  function getCumulativeScores(rec) {
    const leg1OffsetA = state.leg === 2 ? state.duel.leg1.scoreA : 0;
    const leg1OffsetB = state.leg === 2 ? state.duel.leg1.scoreB : 0;
    return {
      totalA: leg1OffsetA + rec.a.scoreAfter,
      totalB: leg1OffsetB + rec.b.scoreAfter,
    };
  }

  function downloadCurrentJson() {
    const text = exportDuelJson(state.duel);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `botarena-seed${state.duel.seed}-${state.duel.logHash}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    state.jsonStatus = { ok: true, msg: `Exported #${state.duel.logHash} (${text.length.toLocaleString()} bytes).` };
    render();
  }

  function botOptions(selectedId, list = getAllSelectableBots()) {
    return list.map((b) => `<option value="${esc(b.id)}" ${b.id === selectedId ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  }

  function renderTopbar() {
    const tabs = [
      ['arena', 'Arena'],
      ['replay', 'Replay'],
      ['leaderboard', 'Leaderboard'],
      ['compare', 'Compare'],
      ['developer', 'Developer & JSON'],
    ].map(([id, label]) =>
      `<button type="button" class="nav-tab ${state.screen === id ? 'is-active' : ''}" data-screen="${id}">${label}</button>`
    ).join('');

    return `
      <header class="topbar">
        <div class="brand">
          <svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="6" fill="#1E293B" stroke="#334155"/>
            <rect x="5" y="8" width="9" height="16" rx="2" fill="#14B8A6"/>
            <rect x="18" y="12" width="9" height="12" rx="2" fill="#EA580C"/>
            <rect x="14" y="4" width="4" height="5" rx="1" fill="#FBBF24"/>
          </svg>
          <span>BotArena</span>
          <span class="brand-sub">Sealed-Bid Duel Engine</span>
        </div>
        <nav class="nav-tabs" aria-label="Primary">${tabs}</nav>
        <div class="topbar-meta">
          <span class="meta-pill">SEED ${state.duel.seed}</span>
          <span class="meta-pill is-accent">#${esc(state.duel.logHash)}</span>
        </div>
      </header>`;
  }

  function renderArenaScreen() {
    const duel = state.duel;
    const legObj = getActiveLegObj();
    const rec = getActiveRecord();
    const botA = findBotById(duel.botA.id, getExtraBots());
    const botB = findBotById(duel.botB.id, getExtraBots());
    const colorA = '#0A6C67';
    const colorB = '#C2410C';
    const totalsNow = getCumulativeScores(rec);

    const windowStart = Math.max(0, Math.min(legObj.records.length - 10, state.orderIndex - 5));
    const visibleRows = legObj.records.slice(windowStart, windowStart + 10).map((row, offset) => {
      const idx = windowStart + offset;
      const isCur = idx === state.orderIndex;
      const formatBid = (side) => {
        if (side.bid !== null) return String(side.bid);
        if (side.reason === 'unclaimable_ceiling') return 'CEIL';
        if (side.reason === 'no_capacity') return 'CAP';
        return 'PASS';
      };
      const bidAText = formatBid(row.a);
      const bidBText = formatBid(row.b);
      const winClass = row.winnerSide === 'A' ? 'is-a' : row.winnerSide === 'B' ? 'is-b' : 'is-none';
      const winText = row.winnerSide === 'A' ? 'A' : row.winnerSide === 'B' ? 'B' : '×';
      return `
        <tr class="${isCur ? 'is-active' : ''}" data-jump-leg="${state.leg}" data-jump-order="${idx}">
          <td class="mono">#${row.orderNumber}</td>
          <td class="mono">${row.size}u · ${row.ceiling}</td>
          <td class="mono" style="color:${row.a.valid ? colorA : '#64748B'};">${bidAText}</td>
          <td class="mono" style="color:${row.b.valid ? colorB : '#64748B'};">${bidBText}</td>
          <td><span class="win-pill ${winClass}">${winText}${row.isTieBreak ? ' TIE' : ''}</span></td>
          <td class="mono" style="text-align:right;">${row.profit > 0 ? `+${row.profit}` : '0'}</td>
        </tr>`;
    }).join('');

    const verdictCls = rec.winnerSide === 'A' ? 'is-a' : rec.winnerSide === 'B' ? 'is-b' : 'is-none';
    const seatABadge = rec.a.seat === 1 ? '<span class="badge badge-seat1">Seat 1 · Tie</span>' : '<span class="badge badge-seat2">Seat 2</span>';
    const seatBBadge = rec.b.seat === 1 ? '<span class="badge badge-seat1">Seat 1 · Tie</span>' : '<span class="badge badge-seat2">Seat 2</span>';

    return `
      <main class="screen">
        <section class="arena-hero">
          <div class="card fighter-card fighter-a">
            <div class="fighter-top">
              <div class="fighter-pick">
                <select class="fighter-select" id="select-bot-a" aria-label="Bot A">${botOptions(state.botAId)}</select>
                ${seatABadge}
              </div>
              <span class="badge badge-neutral">${esc(botA.style)}</span>
            </div>
            <div class="fighter-score-row">
              <div class="fighter-score">${totalsNow.totalA}</div>
              <div class="fighter-sub">
                <div>LEG ${state.leg}: <strong>${rec.a.scoreAfter}</strong> pts</div>
                <div>BID: <strong>${rec.a.bid === null ? 'PASS' : rec.a.bid}</strong> ${rec.a.valid ? '✓' : '·'} ${esc(rec.a.reason === 'ok' ? 'VALID' : rec.a.reason.replaceAll('_', ' ').toUpperCase())}</div>
              </div>
            </div>
            <div class="cap-row">
              <span class="cap-text">CAP ${rec.a.capAfter}/24</span>
              ${renderCapacityTank(rec.a.capAfter, 24, colorA)}
            </div>
          </div>

          <div class="card arena-center">
            <div class="arena-provenance">
              <span class="prov-chip"><span class="prov-label">SEED</span>${duel.seed}</span>
              <span class="prov-chip is-hash"><span class="prov-label" style="color:#99F6E4;">LOG</span>#${esc(duel.logHash)}</span>
            </div>
            <div class="arena-status-line">LEG ${state.leg} OF 2 · ORDER ${rec.orderNumber} / 30 ${state.leg === 2 ? '· SWAPPED' : ''}</div>
            <div class="arena-rules-pill">30 ORDERS · 24 CAP · COST 3/U · LOWEST WINS · TIE: SEAT 1</div>
            <div class="transport-bar">
              <button type="button" class="btn btn-icon" data-action="step-first" title="First order">|◀</button>
              <button type="button" class="btn btn-icon" data-action="step-back" title="Previous order">◀</button>
              <button type="button" class="btn btn-play" data-action="toggle-play">${state.playing ? '❚❚ PAUSE' : '▶ PLAY'}</button>
              <button type="button" class="btn btn-icon" data-action="step-forward" title="Next order">▶</button>
              <button type="button" class="btn btn-icon" data-action="step-last" title="Final order">▶|</button>
              <input id="arena-seed-input" class="seed-inline" type="number" min="0" max="999999" value="${state.seed}" aria-label="Duel seed" title="Seed">
              <button type="button" class="btn" data-action="random-seed" title="Next seed">↻</button>
            </div>
          </div>

          <div class="card fighter-card fighter-b">
            <div class="fighter-top">
              <div class="fighter-pick">
                <select class="fighter-select" id="select-bot-b" aria-label="Bot B">${botOptions(state.botBId)}</select>
                ${seatBBadge}
              </div>
              <span class="badge badge-neutral">${esc(botB.style)}</span>
            </div>
            <div class="fighter-score-row">
              <div class="fighter-score">${totalsNow.totalB}</div>
              <div class="fighter-sub">
                <div>LEG ${state.leg}: <strong>${rec.b.scoreAfter}</strong> pts</div>
                <div>BID: <strong>${rec.b.bid === null ? 'PASS' : rec.b.bid}</strong> ${rec.b.valid ? '✓' : '·'} ${esc(rec.b.reason === 'ok' ? 'VALID' : rec.b.reason.replaceAll('_', ' ').toUpperCase())}</div>
              </div>
            </div>
            <div class="cap-row">
              <span class="cap-text">CAP ${rec.b.capAfter}/24</span>
              ${renderCapacityTank(rec.b.capAfter, 24, colorB)}
            </div>
          </div>
        </section>

        <section class="arena-grid">
          <div class="arena-left">
            <div class="card order-spotlight">
              <div class="spot-head">
                <div class="spot-title">
                  <span class="order-num-badge">ORDER ${rec.orderNumber}</span>
                  ${rec.isTieBreak ? '<span class="badge badge-warn">Tie-Break · Seat 1</span>' : ''}
                  ${!rec.claimable ? '<span class="badge badge-bad">Ceiling ≤ Cost</span>' : ''}
                </div>
                <div class="spot-specs">
                  <span class="spec-pill">SIZE<strong>${rec.size}u</strong></span>
                  <span class="spec-pill">COST<strong>${rec.cost}</strong></span>
                  <span class="spec-pill">CEILING<strong>${rec.ceiling}</strong></span>
                  <span class="spec-pill">FINAL<strong>${duel.totals.scoreA}–${duel.totals.scoreB}</strong></span>
                </div>
              </div>
              ${renderBidScaleBar(rec, colorA, colorB, true)}
              <div class="verdict-strip ${verdictCls}">
                <span>${esc(rec.explanation)}</span>
                <span class="verdict-profit">${rec.profit > 0 ? `+${rec.profit} PTS` : '0 PTS'}</span>
              </div>
            </div>

            <div class="card chart-card">
              ${renderScoreChart(legObj.records, state.orderIndex, duel.botA.name, duel.botB.name, colorA, colorB, `Leg ${state.leg}`)}
            </div>
          </div>

          <aside class="card feed-card">
            <div class="feed-head">
              <span class="feed-title">Order Tape · Leg ${state.leg}</span>
              <div class="leg-pills">
                <button type="button" class="btn btn-sm ${state.leg === 1 ? 'btn-teal' : ''}" data-set-leg="1">Leg 1</button>
                <button type="button" class="btn btn-sm ${state.leg === 2 ? 'btn-teal' : ''}" data-set-leg="2">Leg 2</button>
                <button type="button" class="btn btn-sm" data-screen="replay">Inspect</button>
              </div>
            </div>
            <table class="mini-table">
              <thead>
                <tr>
                  <th>Ord</th>
                  <th>Sz·Ceil</th>
                  <th>${esc(duel.botA.name.split(' ')[0])}</th>
                  <th>${esc(duel.botB.name.split(' ')[0])}</th>
                  <th>Win</th>
                  <th style="text-align:right;">Pts</th>
                </tr>
              </thead>
              <tbody>${visibleRows}</tbody>
            </table>
            <div class="dev-quickbar">
              <span>API: <code>decide(state) → bid | null</code></span>
              <div class="controls-inline">
                <button type="button" class="btn btn-sm" data-action="export-json">Export JSON</button>
                <button type="button" class="btn btn-sm btn-primary" data-screen="developer">Bot SDK</button>
              </div>
            </div>
          </aside>
        </section>

        <section class="card tape-card">
          ${renderOrderTape(duel, state.leg, state.orderIndex, colorA, colorB, false)}
        </section>
      </main>`;
  }

  function renderReplayScreen() {
    const duel = state.duel;
    const legObj = getActiveLegObj();
    const rec = getActiveRecord();
    const colorA = '#0A6C67';
    const colorB = '#C2410C';
    const verdictCls = rec.winnerSide === 'A' ? 'is-a' : rec.winnerSide === 'B' ? 'is-b' : 'is-none';
    const winnerLabel = rec.winnerSide === 'A'
      ? `${duel.botA.name.toUpperCase()} WINS`
      : rec.winnerSide === 'B'
        ? `${duel.botB.name.toUpperCase()} WINS`
        : 'ORDER UNCLAIMED';

    const whyPill = rec.isTieBreak
      ? `EQUAL BIDS (${rec.winningBid} = ${rec.winningBid}) → SEAT 1 PRIORITY TO ${rec.winnerName.toUpperCase()}`
      : rec.outcomeCode === 'unclaimable_ceiling'
        ? `NO VALID BID: CEILING ${rec.ceiling} ≤ COST ${rec.cost}`
        : rec.outcomeCode === 'lower_bid'
          ? `LOWEST VALID BID (${rec.winningBid}) WINS · ${rec.explanation}`
          : rec.outcomeCode === 'opponent_invalid'
            ? `OPPONENT INVALID · ${rec.explanation}`
            : `UNCLAIMED · ${rec.explanation}`;

    return `
      <main class="screen">
        <section class="replay-hero">
          <div class="replay-hero-block">
            <span class="replay-kicker">REPLAY · ${esc(duel.botA.name)} vs ${esc(duel.botB.name)}</span>
            <span class="replay-giant">SEED ${duel.seed}</span>
          </div>
          <div class="replay-hero-block">
            <span class="replay-kicker">${state.importedMode ? 'IMPORTED · HASH VERIFIED ✓' : 'DUEL-LOG HASH · DETERMINISTIC'}</span>
            <span class="replay-giant is-hash">#${esc(duel.logHash)}</span>
          </div>
          <div class="replay-hero-block" style="text-align:right;">
            <span class="replay-kicker">LEG ${state.leg} OF 2 · ${state.leg === 1 ? 'SEAT 1: ' + esc(duel.botA.name) : 'SWAPPED · S1: ' + esc(duel.botB.name)}</span>
            <span class="replay-giant is-order">${rec.orderNumber} / 30</span>
          </div>
        </section>

        <section class="card replay-verdict-card ${verdictCls}">
          <div class="replay-verdict-top">
            <div>
              <div class="replay-winner-big ${verdictCls}">${esc(winnerLabel)}</div>
              <div class="replay-reason-big">${esc(whyPill)}</div>
            </div>
            <div class="replay-profit-box">
              <div class="replay-profit-val">${rec.profit > 0 ? `+${rec.profit} PTS` : '0 PTS'}</div>
              <div class="replay-profit-lbl">SIZE ${rec.size} · COST ${rec.cost} · CEIL ${rec.ceiling}</div>
            </div>
          </div>
          ${renderBidScaleBar(rec, colorA, colorB, false)}
        </section>

        <section class="replay-sides">
          <div class="card replay-side-card is-a">
            <div>
              <span class="badge ${rec.a.seat === 1 ? 'badge-seat1' : 'badge-seat2'}">Seat ${rec.a.seat}${rec.a.seat === 1 ? ' · Priority' : ''}</span>
              <div class="replay-side-name" style="color:${colorA};">${esc(duel.botA.name)}</div>
              <div style="font-size:12px;font-weight:700;color:var(--ink-2);">${esc(rec.a.label)}</div>
            </div>
            <div class="replay-side-metrics">
              <div class="r-metric"><div class="r-metric-lbl">Bid</div><div class="r-metric-val">${rec.a.bid === null ? '—' : rec.a.bid}</div></div>
              <div class="r-metric"><div class="r-metric-lbl">Cap Left</div><div class="r-metric-val">${rec.a.capAfter}</div></div>
              <div class="r-metric"><div class="r-metric-lbl">Leg Pts</div><div class="r-metric-val" style="color:${colorA};">${rec.a.scoreAfter}</div></div>
            </div>
          </div>
          <div class="card replay-side-card is-b">
            <div>
              <span class="badge ${rec.b.seat === 1 ? 'badge-seat1' : 'badge-seat2'}">Seat ${rec.b.seat}${rec.b.seat === 1 ? ' · Priority' : ''}</span>
              <div class="replay-side-name" style="color:${colorB};">${esc(duel.botB.name)}</div>
              <div style="font-size:12px;font-weight:700;color:var(--ink-2);">${esc(rec.b.label)}</div>
            </div>
            <div class="replay-side-metrics">
              <div class="r-metric"><div class="r-metric-lbl">Bid</div><div class="r-metric-val">${rec.b.bid === null ? '—' : rec.b.bid}</div></div>
              <div class="r-metric"><div class="r-metric-lbl">Cap Left</div><div class="r-metric-val">${rec.b.capAfter}</div></div>
              <div class="r-metric"><div class="r-metric-lbl">Leg Pts</div><div class="r-metric-val" style="color:${colorB};">${rec.b.scoreAfter}</div></div>
            </div>
          </div>
        </section>

        <section class="card tape-card">
          ${renderOrderTape(duel, state.leg, state.orderIndex, colorA, colorB, true)}
        </section>

        <section class="card replay-controls">
          <div class="controls-inline">
            <button type="button" class="btn btn-icon" data-action="step-first">|◀</button>
            <button type="button" class="btn" data-action="step-back">◀ Prev Order</button>
            <button type="button" class="btn btn-teal" data-action="step-forward">Next Order ▶</button>
            <button type="button" class="btn btn-icon" data-action="step-last">▶|</button>
            <button type="button" class="btn ${state.leg === 1 ? 'btn-primary' : ''}" data-set-leg="1">Leg 1</button>
            <button type="button" class="btn ${state.leg === 2 ? 'btn-primary' : ''}" data-set-leg="2">Leg 2 (Swapped)</button>
          </div>
          <div class="controls-inline">
            <span style="font-size:12px;font-weight:800;color:var(--ink-2);">FINAL: <strong class="mono">${duel.totals.scoreA}–${duel.totals.scoreB}</strong> (${esc(duel.totals.winnerName)})</span>
            <span class="mono" style="font-size:11px;color:var(--ink-3);">DIGEST ${esc(duel.fullHash)}</span>
            <button type="button" class="btn btn-sm" data-action="export-json">Export JSON</button>
          </div>
        </section>
      </main>`;
  }

  function renderLeaderboardScreen() {
    const pack = LEADERBOARD_SEED_PACKS[state.seedPack] ?? LEADERBOARD_SEED_PACKS.standard;
    const rr = runRoundRobin(BUILT_IN_BOTS, pack.seeds);
    const maxPts = Math.max(1, rr.standings[0]?.leaguePoints ?? 1);

    const rowsHtml = rr.standings.map((row) => `
      <tr class="${row.rank === 1 ? 'is-rank1' : ''}">
        <td><span class="lb-rank-badge">#${row.rank}</span></td>
        <td>
          <span class="lb-bot-name" style="color:${row.rank === 1 ? '#0A6C67' : 'var(--ink)'};">${esc(row.name)}</span>
          <span class="lb-bot-style">${esc(row.style)} · ${row.profitPerUnit} pts/u</span>
        </td>
        <td class="mono" style="font-size:21px;">${row.wins}-${row.draws}-${row.losses}</td>
        <td>
          <span class="lb-pts">${row.leaguePoints}</span>
          <div class="lb-bar-wrap"><div class="lb-bar-fill" style="width:${Math.round((row.leaguePoints / maxPts) * 100)}%;background:${esc(row.color)};"></div></div>
        </td>
        <td class="mono" style="font-size:24px;text-align:right;">${row.avgScore.toFixed(1)}</td>
      </tr>`).join('');

    const shortName = (n) => n.split('-')[0].slice(0, 7);
    const matrixHeaders = [''].concat(rr.standings.map((s) => shortName(s.name)))
      .map((label) => `<div class="mx-head">${esc(label)}</div>`).join('');

    const matrixRows = rr.standings.map((rowBot) => {
      const cells = rr.standings.map((colBot) => {
        if (rowBot.id === colBot.id) return `<div class="mx-cell is-self">—</div>`;
        const cell = rr.matrix[rowBot.id][colBot.id];
        const diff = cell.scoreFor - cell.scoreAgainst;
        const pct = cell.duels ? (cell.wins + 0.5 * cell.draws) / cell.duels : 0.5;
        const cls = pct >= 0.85 ? 'is-strong-win' : pct > 0.5 ? 'is-win' : pct === 0.5 ? 'is-even' : pct <= 0.15 ? 'is-strong-loss' : 'is-loss';
        return `<div class="mx-cell ${cls}" title="${esc(rowBot.name)} vs ${esc(colBot.name)}: ${cell.wins}-${cell.draws}-${cell.losses} (${diff >= 0 ? '+' : ''}${diff})">
          <span class="mx-main">${cell.wins}-${cell.losses}</span>
          <span class="mx-sub">${diff >= 0 ? '+' : ''}${diff}</span>
        </div>`;
      }).join('');
      return `<div class="mx-head mx-row-label">${esc(shortName(rowBot.name))}</div>${cells}`;
    }).join('');

    const packButtons = Object.entries(LEADERBOARD_SEED_PACKS).map(([key, info]) =>
      `<button type="button" class="btn btn-sm ${state.seedPack === key ? 'btn-teal' : ''}" data-seed-pack="${key}">${esc(info.label)}</button>`
    ).join('');

    return `
      <main class="screen">
        <section class="lb-hero">
          <div class="card hero-title-card">
            <div class="hero-title-big">LEADERBOARD</div>
            <div class="hero-title-sub">Round-Robin · Both Seat Orders · 3W / 1D / 0L</div>
          </div>
          <div class="card kpi-card">
            <span class="kpi-lbl">Built-in Bots</span>
            <span class="kpi-val is-teal">${rr.botCount}</span>
          </div>
          <div class="card kpi-card">
            <span class="kpi-lbl">Total Duels</span>
            <span class="kpi-val">${rr.totalDuels}</span>
          </div>
          <div class="card kpi-card">
            <span class="kpi-lbl">Orders Scored</span>
            <span class="kpi-val is-orange">${rr.totalOrders.toLocaleString()}</span>
          </div>
        </section>

        <section class="lb-grid">
          <div class="card lb-table-card">
            <div class="section-heading" style="margin-bottom:6px;">
              <span>Standings · Seeds [${pack.seeds.join(', ')}]</span>
              <div class="controls-inline">${packButtons}</div>
            </div>
            <table class="lb-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Bot</th>
                  <th>W–D–L</th>
                  <th>League Pts</th>
                  <th style="text-align:right;">Avg Score</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>

          <div class="card matrix-card">
            <div class="section-heading">
              <span>Head-to-Head Matrix</span>
              <span class="badge badge-neutral">Row vs Col</span>
            </div>
            <div class="matrix-grid">
              ${matrixHeaders}
              ${matrixRows}
            </div>
            <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700;color:var(--ink-2);padding-top:4px;border-top:1px solid var(--border);">
              <span>Cell = Wins–Losses (Total Δ Pts)</span>
              <span>Tie-break: Seat 1 &gt; Seat 2</span>
            </div>
          </div>
        </section>
      </main>`;
  }

  function renderCompareScreen() {
    const botX = findBotById(state.compareXId, getExtraBots());
    const botY = findBotById(state.compareYId, getExtraBots());
    const opponents = state.compareOpponents.map((id) => findBotById(id, getExtraBots()));
    const cmp = compareBotVersions(botX, botY, opponents, state.compareSeeds);
    const s = cmp.summary;

    const filtered = cmp.changedOrders.filter((row) => {
      if (state.diffFilter === 'flips') return row.winnerChanged;
      if (state.diffFilter === 'gains') return row.profitDelta > 0;
      if (state.diffFilter === 'losses') return row.profitDelta < 0;
      return true;
    }).slice(0, 8);

    const diffRows = filtered.map((row) => {
      const cls = row.profitDelta > 0 ? 'is-pos' : row.profitDelta < 0 ? 'is-neg' : 'is-zero';
      const sign = row.profitDelta > 0 ? '+' : '';
      return `
        <tr>
          <td class="mono">S${row.seed}·L${row.leg}#${row.orderNumber}</td>
          <td>${esc(row.opponentName)}</td>
          <td class="mono">${row.size}u/${row.ceiling}</td>
          <td class="mono">${row.xBid === null ? 'PASS' : row.xBid} <small>(${row.xOutcome[0]})</small></td>
          <td class="mono" style="color:var(--bot-a);">${row.yBid === null ? 'PASS' : row.yBid} <small>(${row.yOutcome[0]})</small></td>
          <td><span class="delta-badge ${cls}">${sign}${row.profitDelta}</span></td>
        </tr>`;
    }).join('');

    const deltaSign = s.scoreDelta >= 0 ? '+' : '';
    const winSign = s.winDelta >= 0 ? '+' : '';

    const displayX = botX.name.includes('v') ? botX.name : `${botX.name} v${Math.round(Number(botX.version || 1))}`;
    const displayY = botY.name.includes('v') ? botY.name : `${botY.name} v${Math.round(Number(botY.version || 2))}`;

    return `
      <main class="screen">
        <section class="cmp-hero">
          <div class="card cmp-title-card">
            <div class="cmp-title-big">${esc(displayX)} <span>→ ${esc(displayY)}</span></div>
            <div class="cmp-title-sub">Same 3 Opponents (${opponents.map((o) => esc(o.name)).join(', ')}) · Seeds [${cmp.seeds.join(', ')}]</div>
          </div>
          <div class="card kpi-card">
            <span class="kpi-lbl">Score Delta</span>
            <span class="kpi-val ${s.scoreDelta >= 0 ? 'is-good' : 'is-orange'}">${deltaSign}${s.scoreDelta}</span>
          </div>
          <div class="card kpi-card">
            <span class="kpi-lbl">Duels Won</span>
            <span class="kpi-val is-teal">${s.winsX} → ${s.winsY} <small style="font-size:18px;color:var(--good);">(${winSign}${s.winDelta})</small></span>
          </div>
          <div class="card kpi-card">
            <span class="kpi-lbl">Orders Flipped</span>
            <span class="kpi-val is-orange">${s.winnerFlips}</span>
          </div>
        </section>

        <section class="cmp-grid">
          <div class="card cmp-chart-card">
            <div class="section-heading">
              <span>Per-Opponent Score &amp; Δ</span>
              <div class="controls-inline">
                <select class="select-ctrl" id="cmp-x-select" aria-label="Version X">${botOptions(state.compareXId)}</select>
                <span>vs</span>
                <select class="select-ctrl" id="cmp-y-select" aria-label="Version Y">${botOptions(state.compareYId)}</select>
              </div>
            </div>
            ${renderCompareChart(cmp.perOpponent, displayX, displayY)}
            <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;color:var(--ink-2);padding-top:6px;border-top:1px solid var(--border);">
              <span>Efficiency: <strong class="mono">${s.efficiencyX} → ${s.efficiencyY} pts/u</strong></span>
              <span>${s.scoreChangedOrders} / ${s.totalOrdersEvaluated} orders shifted score</span>
            </div>
          </div>

          <div class="card cmp-diff-card">
            <div class="section-heading">
              <span>Changed Orders (Top Impact)</span>
              <div class="controls-inline">
                ${[['flips', 'Flips'], ['gains', 'Gains'], ['losses', 'Losses'], ['all', 'All']].map(([k, lbl]) =>
                  `<button type="button" class="btn btn-sm ${state.diffFilter === k ? 'btn-teal' : ''}" data-diff-filter="${k}">${lbl}</button>`
                ).join('')}
              </div>
            </div>
            <table class="diff-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Opponent</th>
                  <th>Sz/Ceil</th>
                  <th>${esc(botX.name)}</th>
                  <th>${esc(botY.name)}</th>
                  <th>Δ Pts</th>
                </tr>
              </thead>
              <tbody>${diffRows}</tbody>
            </table>
          </div>
        </section>

        <footer class="dev-footer-strip">
          <span><strong>Developer API:</strong> <code>decide(state) → integer | null</code> · Zero-network static ES modules</span>
          <div class="controls-inline">
            <button type="button" class="btn btn-sm" data-action="export-json">Export Duel JSON</button>
            <button type="button" class="btn btn-sm btn-primary" data-screen="developer">Open SDK &amp; Importer</button>
          </div>
        </footer>
      </main>`;
  }

  function renderDeveloperScreen() {
    const specRows = BOT_INTERFACE_SPEC.visibleFields.map(([field, desc]) =>
      `<div class="spec-item"><code>${esc(field)}</code> — ${esc(desc)}</div>`
    ).join('');

    const statusHtml = state.jsonStatus
      ? `<div class="status-banner ${state.jsonStatus.ok ? 'is-ok' : 'is-err'}">${esc(state.jsonStatus.msg)}</div>`
      : '';

    return `
      <main class="screen">
        <section class="dev-grid">
          <div class="card dev-card">
            <div class="section-heading">
              <span>Bot Interface Contract</span>
              <span class="badge badge-good">Hidden-Info Safe</span>
            </div>
            <div style="font-size:12px;font-weight:700;color:var(--ink-2);">
              <code>${esc(BOT_INTERFACE_SPEC.signature)}</code> — ${esc(BOT_INTERFACE_SPEC.returnContract)}
            </div>
            <div class="spec-list">${specRows}</div>
            <pre class="code-block"><code>${esc(BOT_TEMPLATE_SOURCE)}</code></pre>
          </div>

          <div class="card dev-card">
            <div class="section-heading">
              <span>Safe Strategy Builder (No eval)</span>
              <span class="badge badge-neutral">Live Duelable</span>
            </div>
            <div class="slider-grid">
              <label class="slider-field"><span class="slider-label-row"><span>Custom Bot Name</span></span>
                <input id="cust-name" class="input-ctrl" type="text" value="${esc(customParams.name)}" maxlength="24">
              </label>
              <label class="slider-field"><span class="slider-label-row"><span>Seat 1 Tie-Break Discount</span><strong class="mono">${customParams.seat1Discount}</strong></span>
                <input id="cust-seat" type="range" min="0" max="3" step="1" value="${customParams.seat1Discount}">
              </label>
              <label class="slider-field"><span class="slider-label-row"><span>Early Surplus Share</span><strong class="mono">${Math.round(customParams.earlySurplusShare * 100)}%</strong></span>
                <input id="cust-early" type="range" min="0.1" max="0.85" step="0.02" value="${customParams.earlySurplusShare}">
              </label>
              <label class="slider-field"><span class="slider-label-row"><span>Late Surplus Share</span><strong class="mono">${Math.round(customParams.lateSurplusShare * 100)}%</strong></span>
                <input id="cust-late" type="range" min="0.05" max="0.7" step="0.02" value="${customParams.lateSurplusShare}">
              </label>
              <label class="slider-field"><span class="slider-label-row"><span>Min Profit / Unit Floor</span><strong class="mono">${Number(customParams.minUnitProfit).toFixed(1)}</strong></span>
                <input id="cust-floor" type="range" min="0" max="3.5" step="0.2" value="${customParams.minUnitProfit}">
              </label>
              <label class="slider-field"><span class="slider-label-row"><span>Conservation Weight</span><strong class="mono">${Number(customParams.conservationWeight).toFixed(2)}</strong></span>
                <input id="cust-cons" type="range" min="0" max="1.2" step="0.05" value="${customParams.conservationWeight}">
              </label>
            </div>
            <div class="controls-inline">
              <button type="button" class="btn btn-teal" data-action="test-custom">Duel Custom vs Taktik</button>
              <button type="button" class="btn" data-action="compare-custom">Compare Custom vs Taktik v1</button>
            </div>

            <div class="section-heading" style="margin-top:6px;padding-top:10px;border-top:1.5px solid var(--border);">
              <span>Duel Log JSON Export / Import &amp; Hash Check</span>
              <span class="badge badge-neutral">#${esc(state.duel.logHash)}</span>
            </div>
            <textarea id="json-log-box" class="json-textarea" spellcheck="false" aria-label="Duel log JSON">${esc(state.jsonBuffer)}</textarea>
            <div class="controls-inline">
              <button type="button" class="btn btn-primary" data-action="import-json">Verify &amp; Load in Replay</button>
              <button type="button" class="btn" data-action="export-json">Download .json</button>
              <button type="button" class="btn" data-action="refresh-json">Reset to Current Duel</button>
            </div>
            ${statusHtml}
          </div>
        </section>
      </main>`;
  }

  function render() {
    let body = '';
    if (state.screen === 'arena') body = renderArenaScreen();
    else if (state.screen === 'replay') body = renderReplayScreen();
    else if (state.screen === 'leaderboard') body = renderLeaderboardScreen();
    else if (state.screen === 'compare') body = renderCompareScreen();
    else body = renderDeveloperScreen();

    rootEl.innerHTML = renderTopbar() + body;
    bindEvents();
  }

  function bindEvents() {
    rootEl.querySelectorAll('[data-screen]').forEach((el) => {
      el.addEventListener('click', () => {
        stopPlayback();
        state.screen = el.dataset.screen;
        render();
      });
    });

    rootEl.querySelectorAll('[data-jump-leg]').forEach((el) => {
      el.addEventListener('click', () => {
        stopPlayback();
        state.leg = Number(el.dataset.jumpLeg);
        state.orderIndex = Number(el.dataset.jumpOrder);
        render();
      });
    });

    rootEl.querySelectorAll('[data-set-leg]').forEach((el) => {
      el.addEventListener('click', () => {
        stopPlayback();
        state.leg = Number(el.dataset.setLeg);
        render();
      });
    });

    rootEl.querySelectorAll('[data-seed-pack]').forEach((el) => {
      el.addEventListener('click', () => {
        state.seedPack = el.dataset.seedPack;
        render();
      });
    });

    rootEl.querySelectorAll('[data-diff-filter]').forEach((el) => {
      el.addEventListener('click', () => {
        state.diffFilter = el.dataset.diffFilter;
        render();
      });
    });

    rootEl.querySelectorAll('[data-action]').forEach((el) => {
      el.addEventListener('click', () => {
        const act = el.dataset.action;
        if (act === 'step-first') { stopPlayback(); state.leg = 1; state.orderIndex = 0; render(); }
        else if (act === 'step-back') stepOrder(-1);
        else if (act === 'step-forward') stepOrder(1);
        else if (act === 'step-last') { stopPlayback(); state.leg = 2; state.orderIndex = 29; render(); }
        else if (act === 'toggle-play') {
          if (state.playing) stopPlayback();
          else startPlayback();
          render();
        } else if (act === 'random-seed') {
          stopPlayback();
          state.seed = ((state.seed * 1664525 + 1013904223) >>> 0) % 9999;
          rebuildDuel(true);
          render();
        } else if (act === 'export-json') {
          downloadCurrentJson();
        } else if (act === 'refresh-json') {
          state.jsonBuffer = exportDuelJson(state.duel);
          state.jsonStatus = { ok: true, msg: `Reloaded canonical JSON for seed ${state.duel.seed} (#${state.duel.logHash}).` };
          render();
        } else if (act === 'import-json') {
          const box = rootEl.querySelector('#json-log-box');
          const raw = box ? box.value : state.jsonBuffer;
          state.jsonBuffer = raw;
          const res = importDuelJson(raw);
          if (res.ok) {
            state.duel = res.log;
            state.seed = res.log.seed;
            state.leg = 1;
            state.orderIndex = 0;
            state.importedMode = true;
            state.jsonStatus = { ok: true, msg: res.verification.reason };
            state.screen = 'replay';
          } else {
            state.jsonStatus = { ok: false, msg: res.error };
          }
          render();
        } else if (act === 'test-custom') {
          customBot = createParameterizedBot(customParams);
          state.botAId = customBot.id;
          state.botBId = 'taktik';
          rebuildDuel(false);
          state.screen = 'arena';
          render();
        } else if (act === 'compare-custom') {
          customBot = createParameterizedBot(customParams);
          state.compareXId = 'taktik-v1';
          state.compareYId = customBot.id;
          state.screen = 'compare';
          render();
        }
      });
    });

    const botASel = rootEl.querySelector('#select-bot-a');
    if (botASel) botASel.addEventListener('change', () => { stopPlayback(); state.botAId = botASel.value; rebuildDuel(false); render(); });
    const botBSel = rootEl.querySelector('#select-bot-b');
    if (botBSel) botBSel.addEventListener('change', () => { stopPlayback(); state.botBId = botBSel.value; rebuildDuel(false); render(); });
    const seedInput = rootEl.querySelector('#arena-seed-input');
    if (seedInput) seedInput.addEventListener('change', () => { stopPlayback(); state.seed = normalizeSeed(seedInput.value); rebuildDuel(false); render(); });

    const cmpX = rootEl.querySelector('#cmp-x-select');
    if (cmpX) cmpX.addEventListener('change', () => { state.compareXId = cmpX.value; render(); });
    const cmpY = rootEl.querySelector('#cmp-y-select');
    if (cmpY) cmpY.addEventListener('change', () => { state.compareYId = cmpY.value; render(); });

    const bindCustom = (id, key, isNumber = true) => {
      const node = rootEl.querySelector(id);
      if (!node) return;
      node.addEventListener('change', () => {
        customParams[key] = isNumber ? Number(node.value) : node.value;
        customBot = createParameterizedBot(customParams);
        render();
      });
    };
    bindCustom('#cust-name', 'name', false);
    bindCustom('#cust-seat', 'seat1Discount', true);
    bindCustom('#cust-early', 'earlySurplusShare', true);
    bindCustom('#cust-late', 'lateSurplusShare', true);
    bindCustom('#cust-floor', 'minUnitProfit', true);
    bindCustom('#cust-cons', 'conservationWeight', true);
  }

  window.addEventListener('keydown', (evt) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (state.screen !== 'arena' && state.screen !== 'replay') return;
    if (evt.key === 'ArrowRight') { evt.preventDefault(); stepOrder(1); }
    else if (evt.key === 'ArrowLeft') { evt.preventDefault(); stepOrder(-1); }
    else if (evt.key === ' ') {
      evt.preventDefault();
      if (state.playing) stopPlayback();
      else startPlayback();
      render();
    }
  });

  rebuildDuel(false);
  render();
  return { state, render, stepOrder, rebuildDuel };
}

const mount = document.getElementById('app');
if (mount) {
  window.__BOTARENA__ = createBotArenaApp(mount);
}
