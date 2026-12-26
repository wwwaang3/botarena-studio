/**
 * Built-in deterministic BotArena strategies and safe custom-bot factory.
 * Every bot implements: { id, name, version, style, color, description, decide(state) -> integer | null }.
 * Bots ONLY receive visible state: size, ceiling, own capacity, cost, order index, ownHistory, rng().
 */

export const BOT_INTERFACE_SPEC = Object.freeze({
  signature: 'decide(state) => integer | null',
  visibleFields: [
    ['orderNumber', '1..30 order index in the current leg'],
    ['ordersRemaining', 'Orders left including this one'],
    ['leg', '1 (A=Seat 1) or 2 (B=Seat 1, seats swapped)'],
    ['seat', 'Your seat (1 wins ties over 2)'],
    ['size', 'Capacity units needed (1..5)'],
    ['ceiling', 'Maximum valid bid (8..28)'],
    ['cost', 'Your cost (3 × size)'],
    ['minValidBid', 'Lowest legal bid (cost + 1)'],
    ['capacity', 'Your remaining capacity (starts at 24)'],
    ['ownHistory', 'Your past outcomes (never opponent current bid)'],
    ['rng()', 'Isolated deterministic float in [0, 1)'],
  ],
  returnContract: 'Return an integer strictly > cost and <= ceiling, or null to pass.',
});

export const DEFAULT_CUSTOM_PARAMS = Object.freeze({
  name: 'Custom Bot',
  earlySurplusShare: 0.42,
  lateSurplusShare: 0.18,
  minUnitProfit: 1.4,
  conservationWeight: 0.6,
  passIfThin: true,
  seat1Discount: 0,
});

function clampInt(value, min, max) {
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

/** Build a safe, deterministic bot from numeric strategy parameters (no eval). */
export function createParameterizedBot(rawParams, id = 'custom', style = 'Custom') {
  const p = { ...DEFAULT_CUSTOM_PARAMS, ...rawParams };
  const name = String(p.name || 'Custom Bot').trim().slice(0, 24) || 'Custom Bot';
  return {
    id,
    name,
    version: '1.0',
    style,
    color: '#6D28D9',
    description: `Parameterized strategy (early ${Math.round(p.earlySurplusShare * 100)}%, late ${Math.round(p.lateSurplusShare * 100)}%, min ${Number(p.minUnitProfit).toFixed(1)}/u).`,
    params: p,
    decide(state) {
      if (!state.canAfford) return null;
      const surplus = state.ceiling - state.cost;
      const progress = (state.orderNumber - 1) / Math.max(1, state.totalOrders - 1);
      const targetCapRatio = state.ordersRemaining / state.totalOrders;
      const actualCapRatio = state.capacity / state.startCapacity;
      const scarcity = Math.max(-0.35, Math.min(0.65, (targetCapRatio - actualCapRatio) * p.conservationWeight * 2.2));
      const baseShare = p.earlySurplusShare + (p.lateSurplusShare - p.earlySurplusShare) * progress;
      const unitProfitFloor = p.minUnitProfit * (1 - progress * 0.65) + Math.max(0, scarcity) * 2.4;
      if (p.passIfThin && surplus / state.size < unitProfitFloor && state.ordersRemaining > 4) {
        return null;
      }
      const seatAdj = state.seat === 1 ? -p.seat1Discount : 0;
      const rawBid = state.cost + surplus * Math.min(0.92, Math.max(0.08, baseShare + scarcity * 0.45)) + seatAdj;
      const bid = clampInt(Math.max(state.minValidBid, rawBid), state.minValidBid, state.maxValidBid);
      if (bid === null) return null;
      if (p.passIfThin && (bid - state.cost) / state.size < Math.max(0.6, unitProfitFloor * 0.55) && state.ordersRemaining > 3) {
        return null;
      }
      return bid;
    },
  };
}

/** 1. Sprint — aggressive low-bidder chasing order volume. */
const sprintBot = {
  id: 'sprint',
  name: 'Sprint',
  version: '1.0',
  style: 'Volume',
  color: '#C2410C',
  description: 'Bids aggressively near cost to seize volume; risks exhausting capacity before high-ceiling orders arrive.',
  decide(state) {
    if (!state.canAfford) return null;
    const surplus = state.ceiling - state.cost;
    const offset = surplus >= 10 ? 2 : 1;
    return clampInt(state.cost + offset, state.minValidBid, state.maxValidBid);
  },
};

/** 2. Marge — high-margin defender bidding high to protect profit per unit. */
const margeBot = {
  id: 'marge',
  name: 'Marge',
  version: '1.0',
  style: 'Margin',
  color: '#B45309',
  description: 'Targets wide profit per unit, skips thin orders, and capitalizes when rivals burn through capacity.',
  decide(state) {
    if (!state.canAfford) return null;
    const surplus = state.ceiling - state.cost;
    const unitSurplus = surplus / state.size;
    if (unitSurplus < 2.2 && state.ordersRemaining > 5) return null;
    const share = state.ordersRemaining <= 6 ? 0.48 : 0.70;
    return clampInt(state.cost + Math.max(2, surplus * share), state.minValidBid, state.maxValidBid);
  },
};

/** 3. Zufall-fix — deterministic seeded pseudo-random bidder. */
const zufallBot = {
  id: 'zufall',
  name: 'Zufall-fix',
  version: '1.0',
  style: 'Seeded RNG',
  color: '#475569',
  description: 'Uses an isolated deterministic PRNG stream per order to sample integer bids within legal bounds.',
  decide(state) {
    if (!state.canAfford) return null;
    const rollPass = state.rng();
    const surplus = state.ceiling - state.cost;
    if (surplus <= 2 && rollPass < 0.35) return null;
    const span = state.maxValidBid - state.minValidBid + 1;
    const pick = state.minValidBid + Math.floor(state.rng() * span);
    return clampInt(pick, state.minValidBid, state.maxValidBid);
  },
};

/** 4. Kestrel — patient late-game pouncer conserving units for orders 13–30. */
const kestrelBot = {
  id: 'kestrel',
  name: 'Kestrel',
  version: '1.0',
  style: 'Late Surge',
  color: '#1D4ED8',
  description: 'Conserves capacity through the opening dozen orders, then undercuts sharply once opponents run dry.',
  decide(state) {
    if (!state.canAfford) return null;
    const surplus = state.ceiling - state.cost;
    const unitSurplus = surplus / state.size;
    if (state.orderNumber <= 12) {
      if (unitSurplus < 2.8) return null;
      return clampInt(state.cost + surplus * 0.56, state.minValidBid, state.maxValidBid);
    }
    if (state.orderNumber <= 22) {
      if (unitSurplus < 1.6 && state.capacity < 10) return null;
      return clampInt(state.cost + surplus * 0.36, state.minValidBid, state.maxValidBid);
    }
    return clampInt(state.cost + Math.max(1, surplus * 0.24), state.minValidBid, state.maxValidBid);
  },
};

/** Version X baseline: Taktik v1 — naive linear capacity pacing. */
export const taktikV1Bot = {
  id: 'taktik-v1',
  name: 'Taktik v1',
  version: '1.0',
  style: 'Linear Pace',
  color: '#64748B',
  description: 'Baseline version X: simple linear pacing based on remaining orders without shadow-price filtering or endgame release.',
  decide(state) {
    if (!state.canAfford) return null;
    const surplus = state.ceiling - state.cost;
    const unitSurplus = surplus / state.size;
    if (unitSurplus < 1.0 && state.ordersRemaining > 6) return null;
    const ratio = state.capacity / state.startCapacity;
    const share = ratio > 0.5 ? 0.45 : 0.62;
    return clampInt(state.cost + surplus * share, state.minValidBid, state.maxValidBid);
  },
};

/** 5. Taktik (v2) — adaptive shadow-price bidder (also Version Y in Compare). */
const taktikV2Bot = {
  id: 'taktik',
  name: 'Taktik',
  version: '2.0',
  style: 'Adaptive v2',
  color: '#0A6C67',
  description: 'Shadow-price optimizer: tracks capacity scarcity vs orders left, filters weak yields, and prices dynamically into endgame.',
  decide(state) {
    if (!state.canAfford) return null;
    const surplus = state.ceiling - state.cost;
    const unitSurplus = surplus / state.size;
    const expectedCapLeft = (state.ordersRemaining / state.totalOrders) * state.startCapacity;
    const capSlack = state.capacity - expectedCapLeft;

    // Estimate recent winning pressure from ownHistory only (no hidden state).
    const recent = state.ownHistory.slice(-6);
    const lostLow = recent.filter((h) => h.myOutcome === 'lost' && h.myBid !== null && h.winningBid !== null && h.winningBid < h.myBid).length;
    const pressureAdj = lostLow >= 3 ? -0.07 : recent.length >= 4 && lostLow === 0 ? 0.05 : 0;

    // Minimum acceptable profit per unit scales with scarcity.
    let shadowPrice = 2.0 - Math.max(-0.9, Math.min(1.1, capSlack * 0.14));
    if (state.ordersRemaining <= 8) shadowPrice *= 0.65;
    if (state.ordersRemaining <= 4) shadowPrice = 0.25;
    if (unitSurplus < shadowPrice) return null;

    // Bid strictly above cost, balancing win probability vs captured margin.
    const seatEdge = state.seat === 1 ? -1 : 0;
    let share;
    if (state.ordersRemaining <= 4) {
      share = 0.30;
    } else if (capSlack > 4) {
      share = 0.34;
    } else if (capSlack < -4) {
      share = 0.60;
    } else {
      share = 0.44 - (state.orderNumber / state.totalOrders) * 0.08;
    }
    share = Math.max(0.18, Math.min(0.76, share + pressureAdj));

    const targetProfit = Math.max(1, Math.min(surplus, surplus * share + seatEdge));
    // Floor slightly higher when surplus is huge so wins stay lucrative.
    const minUnitBid = Math.max(1, Math.floor(state.size * (shadowPrice * 0.58)));
    const bidProfit = Math.min(surplus, Math.max(targetProfit, minUnitBid));
    return clampInt(state.cost + bidProfit, state.minValidBid, state.maxValidBid);
  },
};

export const BUILT_IN_BOTS = [
  sprintBot,
  margeBot,
  taktikV2Bot,
  zufallBot,
  kestrelBot,
];

export const ALL_BOTS = [
  ...BUILT_IN_BOTS,
  taktikV1Bot,
];

export const VERSION_PAIR_DEFAULTS = {
  botXId: 'taktik-v1',
  botYId: 'taktik',
  opponentIds: ['sprint', 'marge', 'zufall'],
  seeds: [11, 42, 77],
};

export const LEADERBOARD_SEED_PACKS = {
  single: { label: '1 Seed (42)', seeds: [42] },
  standard: { label: '5 Seeds', seeds: [11, 42, 77, 108, 256] },
  deep: { label: '12 Seeds', seeds: [3, 7, 11, 19, 42, 55, 77, 93, 108, 144, 201, 256] },
};

export function findBotById(id, extraBots = []) {
  return [...ALL_BOTS, ...extraBots].find((b) => b.id === id) ?? BUILT_IN_BOTS[0];
}

export const BOT_TEMPLATE_SOURCE = `// Save as my-bot.js (zero dependencies, deterministic)
export default {
  id: 'my-bot-v1',
  name: 'My Bot',
  version: '1.0',
  style: 'Custom',
  color: '#6D28D9',
  decide(state) {
    if (!state.canAfford) return null; // pass
    const surplus = state.ceiling - state.cost;
    const pacing = state.capacity / state.startCapacity;
    const share = pacing > 0.5 ? 0.35 : 0.62;
    const bid = Math.round(state.cost + surplus * share);
    return Math.min(state.maxValidBid, Math.max(state.minValidBid, bid));
  },
};`;
