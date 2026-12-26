/**
 * Pure inline SVG chart renderers for BotArena (zero network, zero canvas blur).
 * High-contrast Swiss-studio palette optimized for both 1280×720 and thumbnail legibility.
 */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

/** Render segmented 24-unit capacity tank bar. */
export function renderCapacityTank(remaining, total = 24, color = '#0A6C67') {
  const safeLeft = Math.max(0, Math.min(total, remaining));
  const segs = [];
  for (let i = 0; i < total; i++) {
    const filled = i < safeLeft;
    segs.push(
      `<span class="cap-seg ${filled ? 'is-filled' : 'is-spent'}" style="${filled ? `background:${esc(color)};` : ''}"></span>`
    );
  }
  return `<div class="cap-tank" aria-label="Capacity ${safeLeft} of ${total}">${segs.join('')}</div>`;
}

/** Render horizontal sealed-bid scale showing cost floor, both bids, and ceiling. */
export function renderBidScaleBar(record, colorA = '#0A6C67', colorB = '#C2410C', compact = false) {
  const minVal = record.cost;
  const maxVal = Math.max(record.ceiling, record.cost + 1);
  const span = maxVal - minVal;
  const pct = (v) => Math.max(0, Math.min(100, ((v - minVal) / span) * 100));

  const bidAPos = record.a.bid !== null && record.a.bid >= minVal && record.a.bid <= maxVal ? pct(record.a.bid) : null;
  const bidBPos = record.b.bid !== null && record.b.bid >= minVal && record.b.bid <= maxVal ? pct(record.b.bid) : null;
  const sameBid = bidAPos !== null && bidBPos !== null && record.a.bid === record.b.bid;
  const closeBids = bidAPos !== null && bidBPos !== null && !sameBid && Math.abs(bidAPos - bidBPos) < 12;

  const wonA = record.winnerSide === 'A';
  const wonB = record.winnerSide === 'B';

  const trackClass = record.claimable ? 'bid-track' : 'bid-track is-unclaimable';
  const bidAMarker = bidAPos !== null
    ? `<div class="bid-marker marker-a ${wonA ? 'is-winner' : ''} ${record.a.valid ? '' : 'is-invalid'}" style="left:${bidAPos.toFixed(1)}%; ${closeBids && record.a.bid < record.b.bid ? '--shift:-18px;' : closeBids ? '--shift:18px;' : ''}">
         <span class="bid-tag" style="background:${record.a.valid ? esc(colorA) : '#64748B'};">${esc(record.a.name.split(' ')[0])} ${record.a.bid}${wonA ? ' ★' : ''}</span>
         <span class="bid-pin" style="background:${record.a.valid ? esc(colorA) : '#64748B'};"></span>
       </div>`
    : '';

  const bidBMarker = bidBPos !== null
    ? `<div class="bid-marker marker-b ${wonB ? 'is-winner' : ''} ${record.b.valid ? '' : 'is-invalid'}" style="left:${bidBPos.toFixed(1)}%; ${sameBid ? '--b-offset:46px;' : closeBids && record.b.bid < record.a.bid ? '--shift:-18px;' : closeBids ? '--shift:18px;' : ''}">
         <span class="bid-pin" style="background:${record.b.valid ? esc(colorB) : '#64748B'};"></span>
         <span class="bid-tag" style="background:${record.b.valid ? esc(colorB) : '#64748B'};">${esc(record.b.name.split(' ')[0])} ${record.b.bid}${wonB ? ' ★' : ''}</span>
       </div>`
    : '';

  const midZone = record.claimable
    ? `<div class="bid-valid-zone" style="left:${pct(record.minValidBid).toFixed(1)}%;width:${Math.max(2, 100 - pct(record.minValidBid)).toFixed(1)}%;"></div>`
    : `<div class="bid-dead-zone">CEILING ${record.ceiling} ≤ COST ${record.cost} · NO VALID BID</div>`;

  return `
    <div class="bid-scale ${compact ? 'is-compact' : ''}">
      <div class="bid-scale-labels">
        <span class="scale-end">COST <strong>${record.cost}</strong> <small>(${record.size}×3)</small></span>
        <span class="scale-mid">${record.claimable ? `VALID: <strong>${record.minValidBid}–${record.ceiling}</strong>` : `UNCLAIMABLE ORDER`}</span>
        <span class="scale-end">CEIL <strong>${record.ceiling}</strong></span>
      </div>
      <div class="bid-scale-stage">
        <div class="${trackClass}">${midZone}</div>
        ${bidAMarker}
        ${bidBMarker}
      </div>
    </div>`;
}

/** Render live cumulative score race chart (SVG) for a leg up to currentOrderIndex. */
export function renderScoreChart(records, activeIndex, nameA, nameB, colorA = '#0A6C67', colorB = '#C2410C', legLabel = 'Leg 1') {
  const w = 680;
  const h = 178;
  const padL = 44;
  const padR = 20;
  const padT = 22;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxFinal = Math.max(20, ...records.map((r) => Math.max(r.a.scoreAfter, r.b.scoreAfter)));
  const yMax = Math.ceil(maxFinal / 10) * 10;
  const xOf = (i) => padL + ((i + 1) / records.length) * plotW;
  const yOf = (v) => padT + plotH - (v / yMax) * plotH;

  const visibleCount = Math.max(0, Math.min(records.length, activeIndex + 1));
  const ptsA = [`${padL},${yOf(0).toFixed(1)}`];
  const ptsB = [`${padL},${yOf(0).toFixed(1)}`];
  const ghostA = [`${padL},${yOf(0).toFixed(1)}`];
  const ghostB = [`${padL},${yOf(0).toFixed(1)}`];

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const gx = xOf(i).toFixed(1);
    ghostA.push(`${gx},${yOf(r.a.scoreAfter).toFixed(1)}`);
    ghostB.push(`${gx},${yOf(r.b.scoreAfter).toFixed(1)}`);
    if (i < visibleCount) {
      ptsA.push(`${gx},${yOf(r.a.scoreAfter).toFixed(1)}`);
      ptsB.push(`${gx},${yOf(r.b.scoreAfter).toFixed(1)}`);
    }
  }

  const ticks = [0, Math.round(yMax / 2), yMax];
  const grid = ticks.map((t) => {
    const y = yOf(t).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#E3DFD6" stroke-width="1"/>
            <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" font-size="11" font-weight="700" fill="#64748B" font-family="ui-monospace, Menlo, monospace">${t}</text>`;
  }).join('');

  const xTicks = [1, 10, 20, 30].map((ord) => {
    const x = xOf(ord - 1).toFixed(1);
    return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#EFECE5" stroke-width="1"/>
            <text x="${x}" y="${h - 8}" text-anchor="middle" font-size="11" font-weight="700" fill="#64748B" font-family="ui-monospace, Menlo, monospace">${ord}</text>`;
  }).join('');

  const cur = visibleCount > 0 ? records[visibleCount - 1] : null;
  const cx = cur ? xOf(visibleCount - 1).toFixed(1) : padL;
  const cyA = cur ? yOf(cur.a.scoreAfter).toFixed(1) : yOf(0);
  const cyB = cur ? yOf(cur.b.scoreAfter).toFixed(1) : yOf(0);

  return `
    <svg viewBox="0 0 ${w} ${h}" class="score-chart-svg" role="img" aria-label="Cumulative score curve">
      ${grid}
      ${xTicks}
      <polyline points="${ghostA.join(' ')}" fill="none" stroke="${esc(colorA)}" stroke-opacity="0.18" stroke-width="2" stroke-dasharray="4 4"/>
      <polyline points="${ghostB.join(' ')}" fill="none" stroke="${esc(colorB)}" stroke-opacity="0.18" stroke-width="2" stroke-dasharray="4 4"/>
      <line x1="${cx}" y1="${padT}" x2="${cx}" y2="${padT + plotH}" stroke="#11161D" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.45"/>
      <polyline points="${ptsA.join(' ')}" fill="none" stroke="${esc(colorA)}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
      <polyline points="${ptsB.join(' ')}" fill="none" stroke="${esc(colorB)}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${cx}" cy="${cyA}" r="5.5" fill="${esc(colorA)}" stroke="#fff" stroke-width="2"/>
      <circle cx="${cx}" cy="${cyB}" r="5.5" fill="${esc(colorB)}" stroke="#fff" stroke-width="2"/>
      <text x="${padL}" y="13" font-size="11" font-weight="800" fill="#11161D" letter-spacing="0.06em">${esc(legLabel.toUpperCase())} CUMULATIVE PROFIT</text>
      <g transform="translate(${w - padR - 210}, 5)">
        <rect x="0" y="0" width="10" height="10" rx="2" fill="${esc(colorA)}"/>
        <text x="15" y="9" font-size="11" font-weight="700" fill="#11161D">${esc(nameA)}: ${cur ? cur.a.scoreAfter : 0}</text>
        <rect x="110" y="0" width="10" height="10" rx="2" fill="${esc(colorB)}"/>
        <text x="125" y="9" font-size="11" font-weight="700" fill="#11161D">${esc(nameB)}: ${cur ? cur.b.scoreAfter : 0}</text>
      </g>
    </svg>`;
}

/** Render 30-order scrub tape showing both legs as interactive colored tiles. */
export function renderOrderTape(duel, activeLeg, activeIndex, colorA = '#0A6C67', colorB = '#C2410C', tall = false) {
  const buildRow = (legObj, legNum) => {
    const cells = legObj.records.map((r, idx) => {
      const isCurrent = activeLeg === legNum && activeIndex === idx;
      let bg = '#D9DEE5';
      let fg = '#334155';
      let mark = '·';
      if (r.winnerSide === 'A') {
        bg = colorA;
        fg = '#FFFFFF';
        mark = r.isTieBreak ? 'T' : 'A';
      } else if (r.winnerSide === 'B') {
        bg = colorB;
        fg = '#FFFFFF';
        mark = r.isTieBreak ? 'T' : 'B';
      } else if (!r.claimable) {
        bg = '#CBD5E1';
        fg = '#475569';
        mark = '×';
      }
      return `<button type="button" class="tape-cell ${isCurrent ? 'is-active' : ''} ${r.isTieBreak ? 'is-tie' : ''}" data-jump-leg="${legNum}" data-jump-order="${idx}" style="background:${bg};color:${fg};" title="Leg ${legNum} Order ${r.orderNumber}: ${esc(r.explanation)}">${tall ? (r.orderNumber) : mark}</button>`;
    }).join('');
    return `
      <div class="tape-row">
        <span class="tape-label">L${legNum} <small>S1:${esc(legObj.seat1Name.split(' ')[0])}</small></span>
        <div class="tape-cells">${cells}</div>
      </div>`;
  };
  return `<div class="order-tape ${tall ? 'is-tall' : ''}">${buildRow(duel.leg1, 1)}${buildRow(duel.leg2, 2)}</div>`;
}

/** Render grouped horizontal/vertical bar chart for Version Comparison (Bot X vs Bot Y). */
export function renderCompareChart(perOpponent, labelX = 'v1', labelY = 'v2') {
  const w = 500;
  const h = 304;
  const padL = 104;
  const padR = 128;
  const padT = 38;
  const padB = 22;
  const maxScore = Math.max(40, ...perOpponent.map((p) => Math.max(p.scoreX, p.scoreY)));
  const rowH = (h - padT - padB) / Math.max(1, perOpponent.length);
  const barMaxW = w - padL - padR;

  const rows = perOpponent.map((p, i) => {
    const yBase = padT + i * rowH;
    const wX = Math.max(6, (p.scoreX / maxScore) * barMaxW);
    const wY = Math.max(6, (p.scoreY / maxScore) * barMaxW);
    const deltaSign = p.delta >= 0 ? '+' : '';
    const deltaColor = p.delta > 0 ? '#0F7A4A' : p.delta < 0 ? '#B91C1C' : '#475569';
    return `
      <g>
        <text x="${padL - 12}" y="${yBase + rowH * 0.42}" text-anchor="end" font-size="16" font-weight="800" fill="#11161D">${esc(p.opponentName)}</text>
        <text x="${padL - 12}" y="${yBase + rowH * 0.66}" text-anchor="end" font-size="11" font-weight="700" fill="#64748B" font-family="ui-monospace, Menlo, monospace">${p.recordX} → ${p.recordY}</text>
        <rect x="${padL}" y="${yBase + 10}" width="${wX.toFixed(1)}" height="22" rx="4" fill="#94A3B8"/>
        <text x="${padL + wX + 8}" y="${yBase + 26}" font-size="14" font-weight="800" fill="#475569" font-family="ui-monospace, Menlo, monospace">${p.scoreX}</text>
        <rect x="${padL}" y="${yBase + 38}" width="${wY.toFixed(1)}" height="26" rx="4" fill="#0A6C67"/>
        <text x="${padL + wY + 8}" y="${yBase + 56}" font-size="16" font-weight="900" fill="#0A6C67" font-family="ui-monospace, Menlo, monospace">${p.scoreY}</text>
        <rect x="${w - 72}" y="${yBase + 23}" width="64" height="32" rx="6" fill="${p.delta >= 0 ? '#E7F6EE' : '#FDECEC'}" stroke="${deltaColor}" stroke-width="1.5"/>
        <text x="${w - 40}" y="${yBase + 44}" text-anchor="middle" font-size="14" font-weight="900" fill="${deltaColor}" font-family="ui-monospace, Menlo, monospace">${deltaSign}${p.delta}</text>
      </g>`;
  }).join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" class="compare-chart-svg" role="img" aria-label="Version comparison chart">
      <rect x="${padL}" y="8" width="14" height="14" rx="3" fill="#94A3B8"/>
      <text x="${padL + 20}" y="20" font-size="13" font-weight="800" fill="#475569">${esc(labelX)}</text>
      <rect x="${padL + 128}" y="8" width="14" height="14" rx="3" fill="#0A6C67"/>
      <text x="${padL + 148}" y="20" font-size="13" font-weight="800" fill="#0A6C67">${esc(labelY)}</text>
      <text x="${w - 40}" y="20" text-anchor="middle" font-size="12" font-weight="800" fill="#64748B">DELTA</text>
      ${rows}
    </svg>`;
}
