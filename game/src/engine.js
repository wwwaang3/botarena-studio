/**
 * BotArena sealed-bid delivery order duel engine.
 * Pure, deterministic, zero-network ES module shared by all screens.
 */

export const ARENA_RULES = Object.freeze({
  schema: 'botarena/duel-log/v1',
  ordersPerLeg: 30,
  minSize: 1,
  maxSize: 5,
  minCeiling: 8,
  maxCeiling: 28,
  startCapacity: 24,
  costPerUnit: 3,
  tieBreakSeat: 1,
  leaguePointsWin: 3,
  leaguePointsDraw: 1,
  leaguePointsLoss: 0,
});

/** Normalize any numeric or string seed to an unsigned 32-bit integer. */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.trunc(seed) >>> 0);
  }
  const text = String(seed ?? '1').trim();
  if (/^\d+$/.test(text)) {
    return (Number(text) >>> 0);
  }
  return hashString32(text);
}

/** Deterministic 32-bit FNV-1a hash helper. */
export function hashString32(input, seedOffset = 0x811c9dc5) {
  let h = seedOffset >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic Mulberry32 PRNG returning floats in [0, 1). */
export function createSeededRng(seed) {
  let state = normalizeSeed(seed) >>> 0;
  return function nextFloat() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate a deterministic sequence of 30 sealed-bid delivery orders. */
export function generateOrders(seed) {
  const numericSeed = normalizeSeed(seed);
  const rng = createSeededRng(hashString32(`orders:${numericSeed}:v1`));
  const orders = [];
  for (let i = 0; i < ARENA_RULES.ordersPerLeg; i++) {
    const size = ARENA_RULES.minSize + Math.floor(rng() * (ARENA_RULES.maxSize - ARENA_RULES.minSize + 1));
    const ceiling = ARENA_RULES.minCeiling + Math.floor(rng() * (ARENA_RULES.maxCeiling - ARENA_RULES.minCeiling + 1));
    const cost = size * ARENA_RULES.costPerUnit;
    const minValidBid = cost + 1;
    const claimable = ceiling >= minValidBid;
    orders.push(Object.freeze({
      orderIndex: i,
      orderNumber: i + 1,
      size,
      ceiling,
      cost,
      minValidBid,
      maxValidBid: ceiling,
      maxSurplus: Math.max(0, ceiling - cost),
      claimable,
    }));
  }
  return orders;
}

/** Validate a single bot bid against sealed-bid rules and remaining capacity. */
export function validateBid(rawBid, order, capacity) {
  const cost = order.size * ARENA_RULES.costPerUnit;
  if (order.ceiling <= cost) {
    if (rawBid === null || rawBid === undefined) {
      return { bid: null, valid: false, reason: 'unclaimable_ceiling', label: 'No valid bid (ceiling ≤ cost)' };
    }
    return {
      bid: typeof rawBid === 'number' && Number.isFinite(rawBid) ? rawBid : null,
      valid: false,
      reason: 'unclaimable_ceiling',
      label: 'No valid bid (ceiling ≤ cost)',
    };
  }
  if (capacity < order.size) {
    return {
      bid: typeof rawBid === 'number' && Number.isInteger(rawBid) ? rawBid : null,
      valid: false,
      reason: 'no_capacity',
      label: `No capacity (need ${order.size}, left ${capacity})`,
    };
  }
  if (rawBid === null || rawBid === undefined) {
    return { bid: null, valid: false, reason: 'pass', label: 'Passed' };
  }
  if (typeof rawBid !== 'number' || !Number.isInteger(rawBid)) {
    return { bid: null, valid: false, reason: 'non_integer', label: 'Rejected (non-integer)' };
  }
  if (rawBid <= cost) {
    return { bid: rawBid, valid: false, reason: 'at_or_below_cost', label: `Rejected (${rawBid} ≤ cost ${cost})` };
  }
  if (rawBid > order.ceiling) {
    return { bid: rawBid, valid: false, reason: 'above_ceiling', label: `Rejected (${rawBid} > ceil ${order.ceiling})` };
  }
  return { bid: rawBid, valid: true, reason: 'ok', label: `Valid bid ${rawBid}` };
}

/** Derive an isolated PRNG stream for one bot decision so rivals cannot perturb it. */
function makeBotRng(seed, leg, seat, orderIndex, botId) {
  const key = `bot:${seed}|leg:${leg}|seat:${seat}|ord:${orderIndex}|id:${botId}`;
  return createSeededRng(hashString32(key));
}

/** Build the strictly hidden-info state passed into bot.decide(state). */
function buildBotState(seed, leg, seat, order, capacity, ownHistory, botId) {
  const frozenHistory = Object.freeze(ownHistory.map((item) => Object.freeze({ ...item })));
  return Object.freeze({
    orderIndex: order.orderIndex,
    orderNumber: order.orderNumber,
    totalOrders: ARENA_RULES.ordersPerLeg,
    ordersRemaining: ARENA_RULES.ordersPerLeg - order.orderIndex,
    leg,
    seat,
    tieBreakSeat: ARENA_RULES.tieBreakSeat,
    size: order.size,
    ceiling: order.ceiling,
    costPerUnit: ARENA_RULES.costPerUnit,
    cost: order.cost,
    minValidBid: order.minValidBid,
    maxValidBid: order.maxValidBid,
    capacity,
    startCapacity: ARENA_RULES.startCapacity,
    canAfford: capacity >= order.size && order.claimable,
    ownHistory: frozenHistory,
    rng: makeBotRng(seed, leg, seat, order.orderIndex, botId),
  });
}

function invokeBot(bot, state) {
  try {
    const output = bot.decide(state);
    return output === undefined ? null : output;
  } catch (err) {
    return null;
  }
}

/** Run one 30-order leg with seat1Bot holding Seat 1 (tie-break priority). */
function playLeg(seed, legNumber, orders, seat1Bot, seat2Bot, seat1IsA) {
  let cap1 = ARENA_RULES.startCapacity;
  let cap2 = ARENA_RULES.startCapacity;
  let score1 = 0;
  let score2 = 0;
  let wins1 = 0;
  let wins2 = 0;
  let unclaimed = 0;
  let tieBreaks = 0;
  const hist1 = [];
  const hist2 = [];
  const records = [];

  for (let i = 0; i < orders.length; i++) {
    const order = orders[i];
    const cap1Before = cap1;
    const cap2Before = cap2;
    const score1Before = score1;
    const score2Before = score2;

    const raw1 = invokeBot(seat1Bot, buildBotState(seed, legNumber, 1, order, cap1, hist1, seat1Bot.id));
    const raw2 = invokeBot(seat2Bot, buildBotState(seed, legNumber, 2, order, cap2, hist2, seat2Bot.id));
    const check1 = validateBid(raw1, order, cap1);
    const check2 = validateBid(raw2, order, cap2);

    let winnerSeat = null;
    let winningBid = null;
    let profit = 0;
    let outcomeCode = 'unclaimed';
    let explanation = '';
    let isTieBreak = false;

    if (!order.claimable) {
      unclaimed++;
      outcomeCode = 'unclaimable_ceiling';
      explanation = `Unclaimed: ceiling ${order.ceiling} ≤ cost ${order.cost} (${order.size}×${ARENA_RULES.costPerUnit})`;
    } else if (check1.valid && check2.valid) {
      if (check1.bid < check2.bid) {
        winnerSeat = 1;
        winningBid = check1.bid;
        profit = check1.bid - order.cost;
        outcomeCode = 'lower_bid';
        explanation = `${seat1Bot.name} (Seat 1) won with lower bid ${check1.bid} vs ${check2.bid}`;
      } else if (check2.bid < check1.bid) {
        winnerSeat = 2;
        winningBid = check2.bid;
        profit = check2.bid - order.cost;
        outcomeCode = 'lower_bid';
        explanation = `${seat2Bot.name} (Seat 2) won with lower bid ${check2.bid} vs ${check1.bid}`;
      } else {
        winnerSeat = ARENA_RULES.tieBreakSeat;
        winningBid = check1.bid;
        profit = check1.bid - order.cost;
        isTieBreak = true;
        tieBreaks++;
        outcomeCode = 'tie_break_seat1';
        explanation = `Tie at ${check1.bid}: Seat 1 priority awards order to ${seat1Bot.name}`;
      }
    } else if (check1.valid) {
      winnerSeat = 1;
      winningBid = check1.bid;
      profit = check1.bid - order.cost;
      outcomeCode = 'opponent_invalid';
      explanation = `${seat1Bot.name} (Seat 1) won alone — ${seat2Bot.name} ${check2.label.toLowerCase()}`;
    } else if (check2.valid) {
      winnerSeat = 2;
      winningBid = check2.bid;
      profit = check2.bid - order.cost;
      outcomeCode = 'opponent_invalid';
      explanation = `${seat2Bot.name} (Seat 2) won alone — ${seat1Bot.name} ${check1.label.toLowerCase()}`;
    } else {
      unclaimed++;
      outcomeCode = (check1.reason === 'pass' && check2.reason === 'pass') ? 'both_passed' : 'no_valid_bid';
      explanation = `Unclaimed: ${seat1Bot.name} ${check1.label.toLowerCase()}; ${seat2Bot.name} ${check2.label.toLowerCase()}`;
    }

    if (winnerSeat === 1) {
      cap1 -= order.size;
      score1 += profit;
      wins1++;
    } else if (winnerSeat === 2) {
      cap2 -= order.size;
      score2 += profit;
      wins2++;
    }

    hist1.push({
      orderNumber: order.orderNumber,
      size: order.size,
      ceiling: order.ceiling,
      myBid: check1.bid,
      myValid: check1.valid,
      myOutcome: winnerSeat === 1 ? 'won' : winnerSeat === 2 ? 'lost' : 'unclaimed',
      winningBid,
      myCapacityAfter: cap1,
      myProfit: winnerSeat === 1 ? profit : 0,
    });
    hist2.push({
      orderNumber: order.orderNumber,
      size: order.size,
      ceiling: order.ceiling,
      myBid: check2.bid,
      myValid: check2.valid,
      myOutcome: winnerSeat === 2 ? 'won' : winnerSeat === 1 ? 'lost' : 'unclaimed',
      winningBid,
      myCapacityAfter: cap2,
      myProfit: winnerSeat === 2 ? profit : 0,
    });

    const winnerSide = winnerSeat === null ? null : (winnerSeat === 1 ? (seat1IsA ? 'A' : 'B') : (seat1IsA ? 'B' : 'A'));
    const winnerId = winnerSeat === null ? null : (winnerSeat === 1 ? seat1Bot.id : seat2Bot.id);
    const winnerName = winnerSeat === null ? 'Unclaimed' : (winnerSeat === 1 ? seat1Bot.name : seat2Bot.name);

    const sideA = seat1IsA
      ? { id: seat1Bot.id, name: seat1Bot.name, seat: 1, bid: check1.bid, valid: check1.valid, reason: check1.reason, label: check1.label, capBefore: cap1Before, capAfter: cap1, scoreBefore: score1Before, scoreAfter: score1, profitDelta: winnerSeat === 1 ? profit : 0 }
      : { id: seat2Bot.id, name: seat2Bot.name, seat: 2, bid: check2.bid, valid: check2.valid, reason: check2.reason, label: check2.label, capBefore: cap2Before, capAfter: cap2, scoreBefore: score2Before, scoreAfter: score2, profitDelta: winnerSeat === 2 ? profit : 0 };

    const sideB = seat1IsA
      ? { id: seat2Bot.id, name: seat2Bot.name, seat: 2, bid: check2.bid, valid: check2.valid, reason: check2.reason, label: check2.label, capBefore: cap2Before, capAfter: cap2, scoreBefore: score2Before, scoreAfter: score2, profitDelta: winnerSeat === 2 ? profit : 0 }
      : { id: seat1Bot.id, name: seat1Bot.name, seat: 1, bid: check1.bid, valid: check1.valid, reason: check1.reason, label: check1.label, capBefore: cap1Before, capAfter: cap1, scoreBefore: score1Before, scoreAfter: score1, profitDelta: winnerSeat === 1 ? profit : 0 };

    records.push({
      leg: legNumber,
      orderIndex: order.orderIndex,
      orderNumber: order.orderNumber,
      size: order.size,
      ceiling: order.ceiling,
      cost: order.cost,
      minValidBid: order.minValidBid,
      claimable: order.claimable,
      seat1Id: seat1Bot.id,
      seat2Id: seat2Bot.id,
      seat1Bid: check1.bid,
      seat2Bid: check2.bid,
      winnerSeat,
      winnerSide,
      winnerId,
      winnerName,
      winningBid,
      profit,
      isTieBreak,
      outcomeCode,
      explanation,
      a: sideA,
      b: sideB,
    });
  }

  const scoreA = seat1IsA ? score1 : score2;
  const scoreB = seat1IsA ? score2 : score1;
  const capLeftA = seat1IsA ? cap1 : cap2;
  const capLeftB = seat1IsA ? cap2 : cap1;
  const winsA = seat1IsA ? wins1 : wins2;
  const winsB = seat1IsA ? wins2 : wins1;

  return {
    leg: legNumber,
    seat1Id: seat1Bot.id,
    seat1Name: seat1Bot.name,
    seat2Id: seat2Bot.id,
    seat2Name: seat2Bot.name,
    scoreA,
    scoreB,
    capLeftA,
    capLeftB,
    capUsedA: ARENA_RULES.startCapacity - capLeftA,
    capUsedB: ARENA_RULES.startCapacity - capLeftB,
    winsA,
    winsB,
    unclaimed,
    tieBreaks,
    records,
  };
}

/** Build canonical payload used to compute and verify a duel log's deterministic hash. */
export function buildCanonicalHashPayload(log) {
  return JSON.stringify({
    schema: log.schema,
    seed: log.seed,
    rules: {
      ordersPerLeg: log.rules.ordersPerLeg,
      startCapacity: log.rules.startCapacity,
      costPerUnit: log.rules.costPerUnit,
      tieBreakSeat: log.rules.tieBreakSeat,
    },
    botA: log.botA.id,
    botB: log.botB.id,
    orders: log.orders.map((o) => [o.size, o.ceiling]),
    leg1: log.leg1.records.map((r) => [r.a.bid, r.b.bid, r.winnerSeat, r.profit, r.a.capAfter, r.b.capAfter]),
    leg2: log.leg2.records.map((r) => [r.a.bid, r.b.bid, r.winnerSeat, r.profit, r.a.capAfter, r.b.capAfter]),
    totals: [log.totals.scoreA, log.totals.scoreB, log.totals.winnerSide],
  });
}

/** Compute deterministic 64-bit hex digest and 8-char uppercase short hash for a duel log. */
export function computeDuelHash(log) {
  const payload = buildCanonicalHashPayload(log);
  const h1 = hashString32(payload, 0x811c9dc5);
  const h2 = hashString32(payload, 0x9e3779b9);
  const fullHash = h1.toString(16).padStart(8, '0').toUpperCase() + h2.toString(16).padStart(8, '0').toUpperCase();
  return {
    shortHash: fullHash.slice(0, 8),
    fullHash,
  };
}

/** Run a complete two-leg seat-swapped sealed-bid duel for a given seed. */
export function runDuel(botA, botB, seedInput = 42) {
  const seed = normalizeSeed(seedInput);
  const orders = generateOrders(seed);
  const leg1 = playLeg(seed, 1, orders, botA, botB, true);
  const leg2 = playLeg(seed, 2, orders, botB, botA, false);

  const scoreA = leg1.scoreA + leg2.scoreA;
  const scoreB = leg1.scoreB + leg2.scoreB;
  const winnerSide = scoreA > scoreB ? 'A' : scoreB > scoreA ? 'B' : 'DRAW';
  const winnerId = winnerSide === 'A' ? botA.id : winnerSide === 'B' ? botB.id : null;
  const winnerName = winnerSide === 'A' ? botA.name : winnerSide === 'B' ? botB.name : 'Draw';

  const log = {
    schema: ARENA_RULES.schema,
    seed,
    rules: { ...ARENA_RULES },
    botA: { id: botA.id, name: botA.name, version: botA.version ?? '1.0', style: botA.style ?? 'Built-in' },
    botB: { id: botB.id, name: botB.name, version: botB.version ?? '1.0', style: botB.style ?? 'Built-in' },
    orders: orders.map((o) => ({ orderNumber: o.orderNumber, size: o.size, ceiling: o.ceiling, cost: o.cost, claimable: o.claimable })),
    leg1,
    leg2,
    totals: {
      scoreA,
      scoreB,
      margin: Math.abs(scoreA - scoreB),
      winnerSide,
      winnerId,
      winnerName,
      isDraw: winnerSide === 'DRAW',
      ordersWonA: leg1.winsA + leg2.winsA,
      ordersWonB: leg1.winsB + leg2.winsB,
      unclaimed: leg1.unclaimed + leg2.unclaimed,
      tieBreaks: leg1.tieBreaks + leg2.tieBreaks,
      capUsedA: leg1.capUsedA + leg2.capUsedA,
      capUsedB: leg1.capUsedB + leg2.capUsedB,
      capTotal: ARENA_RULES.startCapacity * 2,
    },
  };

  const { shortHash, fullHash } = computeDuelHash(log);
  log.logHash = shortHash;
  log.fullHash = fullHash;
  return log;
}

/** Run round-robin leaderboard where every ordered pair plays on every seed. */
export function runRoundRobin(bots, seeds = [11, 42, 77, 108, 256]) {
  const cleanSeeds = seeds.map(normalizeSeed);
  const stats = new Map();
  const matrix = new Map();

  for (const bot of bots) {
    stats.set(bot.id, {
      id: bot.id,
      name: bot.name,
      style: bot.style ?? 'Built-in',
      color: bot.color ?? '#0A6C67',
      duels: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      leaguePoints: 0,
      totalScore: 0,
      avgScore: 0,
      totalMargin: 0,
      ordersWon: 0,
      capUsed: 0,
      capTotal: 0,
      tieBreaksWon: 0,
      winRate: 0,
      profitPerUnit: 0,
    });
    const row = new Map();
    for (const opp of bots) {
      row.set(opp.id, { wins: 0, draws: 0, losses: 0, duels: 0, scoreFor: 0, scoreAgainst: 0, leaguePoints: 0 });
    }
    matrix.set(bot.id, row);
  }

  const duels = [];
  for (let i = 0; i < bots.length; i++) {
    for (let j = 0; j < bots.length; j++) {
      if (i === j) continue;
      const botA = bots[i];
      const botB = bots[j];
      for (const seed of cleanSeeds) {
        const duel = runDuel(botA, botB, seed);
        duels.push({
          seed,
          botAId: botA.id,
          botBId: botB.id,
          scoreA: duel.totals.scoreA,
          scoreB: duel.totals.scoreB,
          winnerSide: duel.totals.winnerSide,
          logHash: duel.logHash,
        });

        const sA = stats.get(botA.id);
        const sB = stats.get(botB.id);
        const mAB = matrix.get(botA.id).get(botB.id);
        const mBA = matrix.get(botB.id).get(botA.id);

        sA.duels++;
        sB.duels++;
        sA.totalScore += duel.totals.scoreA;
        sB.totalScore += duel.totals.scoreB;
        sA.totalMargin += duel.totals.scoreA - duel.totals.scoreB;
        sB.totalMargin += duel.totals.scoreB - duel.totals.scoreA;
        sA.ordersWon += duel.totals.ordersWonA;
        sB.ordersWon += duel.totals.ordersWonB;
        sA.capUsed += duel.totals.capUsedA;
        sB.capUsed += duel.totals.capUsedB;
        sA.capTotal += duel.totals.capTotal;
        sB.capTotal += duel.totals.capTotal;

        for (const rec of [...duel.leg1.records, ...duel.leg2.records]) {
          if (rec.isTieBreak) {
            if (rec.winnerSide === 'A') sA.tieBreaksWon++;
            else if (rec.winnerSide === 'B') sB.tieBreaksWon++;
          }
        }

        mAB.duels++;
        mBA.duels++;
        mAB.scoreFor += duel.totals.scoreA;
        mAB.scoreAgainst += duel.totals.scoreB;
        mBA.scoreFor += duel.totals.scoreB;
        mBA.scoreAgainst += duel.totals.scoreA;

        if (duel.totals.winnerSide === 'A') {
          sA.wins++;
          sB.losses++;
          sA.leaguePoints += ARENA_RULES.leaguePointsWin;
          mAB.wins++;
          mBA.losses++;
          mAB.leaguePoints += ARENA_RULES.leaguePointsWin;
        } else if (duel.totals.winnerSide === 'B') {
          sB.wins++;
          sA.losses++;
          sB.leaguePoints += ARENA_RULES.leaguePointsWin;
          mBA.wins++;
          mAB.losses++;
          mBA.leaguePoints += ARENA_RULES.leaguePointsWin;
        } else {
          sA.draws++;
          sB.draws++;
          sA.leaguePoints += ARENA_RULES.leaguePointsDraw;
          sB.leaguePoints += ARENA_RULES.leaguePointsDraw;
          mAB.draws++;
          mBA.draws++;
          mAB.leaguePoints += ARENA_RULES.leaguePointsDraw;
          mBA.leaguePoints += ARENA_RULES.leaguePointsDraw;
        }
      }
    }
  }

  const standings = [...stats.values()].map((row) => ({
    ...row,
    avgScore: row.duels ? Number((row.totalScore / row.duels).toFixed(1)) : 0,
    avgMargin: row.duels ? Number((row.totalMargin / row.duels).toFixed(1)) : 0,
    winRate: row.duels ? Number(((row.wins + 0.5 * row.draws) / row.duels * 100).toFixed(1)) : 0,
    profitPerUnit: row.capUsed ? Number((row.totalScore / row.capUsed).toFixed(2)) : 0,
  })).sort((a, b) =>
    b.leaguePoints - a.leaguePoints ||
    b.avgScore - a.avgScore ||
    b.wins - a.wins ||
    a.name.localeCompare(b.name)
  );

  standings.forEach((row, idx) => { row.rank = idx + 1; });

  return {
    seeds: cleanSeeds,
    botCount: bots.length,
    totalDuels: duels.length,
    totalLegs: duels.length * 2,
    totalOrders: duels.length * 2 * ARENA_RULES.ordersPerLeg,
    standings,
    matrix: Object.fromEntries(
      [...matrix.entries()].map(([k, v]) => [k, Object.fromEntries(v.entries())])
    ),
    duels,
  };
}

/** Compare two bot versions X and Y against identical opponents on identical seeds. */
export function compareBotVersions(botX, botY, opponents, seeds = [11, 42, 77]) {
  const cleanSeeds = seeds.map(normalizeSeed);
  const perOpponent = [];
  const changedOrders = [];

  let totalScoreX = 0;
  let totalScoreY = 0;
  let totalOppScoreX = 0;
  let totalOppScoreY = 0;
  let winsX = 0;
  let winsY = 0;
  let drawsX = 0;
  let drawsY = 0;
  let lossesX = 0;
  let lossesY = 0;
  let capUsedX = 0;
  let capUsedY = 0;
  let winnerFlips = 0;
  let scoreChangedOrders = 0;
  let totalOrdersEvaluated = 0;

  for (const opp of opponents) {
    let oppScoreX = 0;
    let oppScoreY = 0;
    let oppWinsX = 0;
    let oppWinsY = 0;
    let oppDrawsX = 0;
    let oppDrawsY = 0;
    let oppLossesX = 0;
    let oppLossesY = 0;
    let oppFlips = 0;

    for (const seed of cleanSeeds) {
      const duelX = runDuel(botX, opp, seed);
      const duelY = runDuel(botY, opp, seed);

      oppScoreX += duelX.totals.scoreA;
      oppScoreY += duelY.totals.scoreA;
      totalScoreX += duelX.totals.scoreA;
      totalScoreY += duelY.totals.scoreA;
      totalOppScoreX += duelX.totals.scoreB;
      totalOppScoreY += duelY.totals.scoreB;
      capUsedX += duelX.totals.capUsedA;
      capUsedY += duelY.totals.capUsedA;

      if (duelX.totals.winnerSide === 'A') { oppWinsX++; winsX++; }
      else if (duelX.totals.winnerSide === 'DRAW') { oppDrawsX++; drawsX++; }
      else { oppLossesX++; lossesX++; }

      if (duelY.totals.winnerSide === 'A') { oppWinsY++; winsY++; }
      else if (duelY.totals.winnerSide === 'DRAW') { oppDrawsY++; drawsY++; }
      else { oppLossesY++; lossesY++; }

      for (const legKey of ['leg1', 'leg2']) {
        const recsX = duelX[legKey].records;
        const recsY = duelY[legKey].records;
        for (let i = 0; i < recsX.length; i++) {
          totalOrdersEvaluated++;
          const rx = recsX[i];
          const ry = recsY[i];
          const winnerChanged = rx.winnerSide !== ry.winnerSide;
          const profitDelta = ry.a.profitDelta - rx.a.profitDelta;
          const bidChanged = rx.a.bid !== ry.a.bid;
          if (winnerChanged) { winnerFlips++; oppFlips++; }
          if (winnerChanged || profitDelta !== 0) {
            scoreChangedOrders++;
            changedOrders.push({
              seed,
              opponentId: opp.id,
              opponentName: opp.name,
              leg: rx.leg,
              orderNumber: rx.orderNumber,
              size: rx.size,
              ceiling: rx.ceiling,
              cost: rx.cost,
              xBid: rx.a.bid,
              yBid: ry.a.bid,
              xOutcome: rx.winnerSide === 'A' ? 'WIN' : rx.winnerSide === 'B' ? 'LOSS' : 'NONE',
              yOutcome: ry.winnerSide === 'A' ? 'WIN' : ry.winnerSide === 'B' ? 'LOSS' : 'NONE',
              xProfit: rx.a.profitDelta,
              yProfit: ry.a.profitDelta,
              profitDelta,
              oppBidX: rx.b.bid,
              oppBidY: ry.b.bid,
              winnerChanged,
              bidChanged,
              duelHashX: duelX.logHash,
              duelHashY: duelY.logHash,
            });
          }
        }
      }
    }

    perOpponent.push({
      opponentId: opp.id,
      opponentName: opp.name,
      opponentColor: opp.color ?? '#505866',
      duels: cleanSeeds.length,
      scoreX: oppScoreX,
      scoreY: oppScoreY,
      delta: oppScoreY - oppScoreX,
      avgX: Number((oppScoreX / cleanSeeds.length).toFixed(1)),
      avgY: Number((oppScoreY / cleanSeeds.length).toFixed(1)),
      recordX: `${oppWinsX}-${oppDrawsX}-${oppLossesX}`,
      recordY: `${oppWinsY}-${oppDrawsY}-${oppLossesY}`,
      winsX: oppWinsX,
      winsY: oppWinsY,
      flips: oppFlips,
    });
  }

  changedOrders.sort((a, b) => Math.abs(b.profitDelta) - Math.abs(a.profitDelta) || a.seed - b.seed || a.leg - b.leg || a.orderNumber - b.orderNumber);

  const totalDuels = opponents.length * cleanSeeds.length;
  return {
    seeds: cleanSeeds,
    botX: { id: botX.id, name: botX.name, version: botX.version ?? 'v1' },
    botY: { id: botY.id, name: botY.name, version: botY.version ?? 'v2' },
    opponents: opponents.map((o) => ({ id: o.id, name: o.name })),
    summary: {
      totalDuels,
      totalOrdersEvaluated,
      scoreX: totalScoreX,
      scoreY: totalScoreY,
      scoreDelta: totalScoreY - totalScoreX,
      avgDelta: totalDuels ? Number(((totalScoreY - totalScoreX) / totalDuels).toFixed(1)) : 0,
      marginX: totalScoreX - totalOppScoreX,
      marginY: totalScoreY - totalOppScoreY,
      winsX,
      drawsX,
      lossesX,
      winsY,
      drawsY,
      lossesY,
      winDelta: winsY - winsX,
      winnerFlips,
      scoreChangedOrders,
      efficiencyX: capUsedX ? Number((totalScoreX / capUsedX).toFixed(2)) : 0,
      efficiencyY: capUsedY ? Number((totalScoreY / capUsedY).toFixed(2)) : 0,
    },
    perOpponent,
    changedOrders,
  };
}

/** Serialize a complete duel log as formatted JSON. */
export function exportDuelJson(duelLog) {
  return JSON.stringify(duelLog, null, 2);
}

/** Verify integrity and deterministic hash of a parsed duel log. */
export function verifyDuelLog(log) {
  if (!log || typeof log !== 'object') {
    return { valid: false, reason: 'JSON root must be an object.' };
  }
  if (log.schema !== ARENA_RULES.schema) {
    return { valid: false, reason: `Expected schema "${ARENA_RULES.schema}".` };
  }
  if (!log.leg1?.records || !log.leg2?.records || !Array.isArray(log.orders)) {
    return { valid: false, reason: 'Missing orders, leg1, or leg2 records.' };
  }
  if (log.orders.length !== ARENA_RULES.ordersPerLeg || log.leg1.records.length !== ARENA_RULES.ordersPerLeg || log.leg2.records.length !== ARENA_RULES.ordersPerLeg) {
    return { valid: false, reason: `Each duel must have exactly ${ARENA_RULES.ordersPerLeg} orders per leg.` };
  }
  const recomputed = computeDuelHash(log);
  const hashMatches = !log.logHash || log.logHash === recomputed.shortHash;
  const fullMatches = !log.fullHash || log.fullHash === recomputed.fullHash;
  return {
    valid: hashMatches && fullMatches,
    expectedHash: recomputed.shortHash,
    expectedFullHash: recomputed.fullHash,
    providedHash: log.logHash ?? null,
    reason: hashMatches && fullMatches
      ? `Verified deterministic hash #${recomputed.shortHash}`
      : `Hash mismatch: file says #${log.logHash ?? 'none'}, recomputed #${recomputed.shortHash}`,
  };
}

/** Parse and validate an imported duel log JSON string. */
export function importDuelJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err.message}` };
  }
  const verification = verifyDuelLog(parsed);
  if (!verification.valid) {
    return { ok: false, error: verification.reason, verification, log: parsed };
  }
  return { ok: true, log: parsed, verification };
}
