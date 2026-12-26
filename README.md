# botarena-studio

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/wwwaang3/botarena-studio/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/wwwaang3/botarena-studio/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena** is a zero-network, static browser application in which autonomous bots compete in deterministic sealed-bid delivery-order duels. Watch duels order by order, replay any seed with hash verification, inspect a round-robin leaderboard with head-to-head matrix, compare bot versions on identical tasks, and export/import verified JSON duel logs.

## Open the app

No build step or external packages are required. From the repository root:

```sh
node serve.ts
# open http://127.0.0.1:8080
```

To build the make.fun dossier output locally:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Sealed-bid delivery order rules

- **30 orders** per leg; each order requires **1–5 capacity units** and pays at most **8–28 points**.
- Both bots start each leg with **24 capacity units**.
- Cost is **3 points per capacity unit**. A bid is valid only if it is an **integer strictly above `3 × size`**, **at most the price ceiling**, and the bot has enough remaining capacity.
- **Lowest valid bid wins**; equal valid bids go to **fixed Seat 1 priority** (`Seat 1 > Seat 2`). Orders with no valid bid go to nobody.
- Winner spends `size` capacity and earns `bid - 3 × size`.
- Every order sequence is played **twice with seats swapped** (Leg 1: A=Seat 1, B=Seat 2; Leg 2: B=Seat 1, A=Seat 2), resetting both capacities to 24. Higher combined profit wins; equal totals are a draw.

## Screens

1. **Arena** — Live duel viewer with bot selectors, seed picker, play/pause/step controls, horizontal bid-vs-cost-vs-ceiling scale, live cumulative profit chart, capacity tanks, order feed, and dual-leg 30-order tape.
2. **Replay** — Reopen any duel from its seed (or imported JSON), step through every order across both legs, and read the exact win/loss/tie-break/unclaimable reason beside the prominent seed and deterministic duel-log hash.
3. **Leaderboard** — Round-robin across all 5 built-in bots (every ordered pair, both seat orders, switchable 1 / 5 / 12 seed packs) with W–D–L, league points (3 win / 1 draw / 0 loss), average score, unit efficiency, and a 5×5 head-to-head matrix.
4. **Compare** — Side-by-side bot version comparison (default `Taktik v1` vs `Taktik v2`) against the same three opponents (`Sprint`, `Marge`, `Zufall-fix`) on identical seeds, with per-opponent delta bars and a filterable table of every order whose outcome changed.
5. **Developer & JSON** — Full `decide(state)` interface contract, zero-`eval` parameterized custom bot builder, copyable ES module template, and canonical JSON duel-log export/import with hash tamper verification.

## Built-in bots

- **Sprint** — Aggressive low-bidder chasing order volume.
- **Marge** — High-margin specialist that skips thin orders and capitalizes on late scarcity.
- **Taktik** (`v2`) — Adaptive shadow-price optimizer that calibrates yield floors and endgame release from capacity slack and its own history.
- **Zufall-fix** — Deterministic seeded pseudo-random bidder with an isolated per-bot PRNG stream.
- **Kestrel** — Patient late-game pouncer that conserves units during orders 1–12.
- **Taktik v1** — Linear-pacing baseline included for side-by-side version comparison against Taktik v2.

## Bot interface & how to add a bot

Every bot is a deterministic plain JS object with a `decide(state)` method:

```js
export default {
  id: 'my-bot-v1',
  name: 'My Bot',
  version: '1.0',
  style: 'Custom',
  color: '#6D28D9',
  decide(state) {
    if (!state.canAfford) return null; // pass
    const surplus = state.ceiling - state.cost;
    const bid = Math.round(state.cost + surplus * 0.4);
    return Math.min(state.maxValidBid, Math.max(state.minValidBid, bid));
  },
};
```

Visible fields passed to `decide(state)` (frozen, hidden-info safe — opponent's current bid and remaining capacity are never exposed): `orderIndex`, `orderNumber`, `totalOrders`, `ordersRemaining`, `leg`, `seat`, `tieBreakSeat`, `size`, `ceiling`, `costPerUnit`, `cost`, `minValidBid`, `maxValidBid`, `capacity`, `startCapacity`, `canAfford`, `ownHistory`, and `rng()`.

To add a permanent bot, append your bot object to `BUILT_IN_BOTS` in `game/src/bots.js`. It automatically appears in Arena, Replay, Leaderboard, and Compare.

## Determinism & JSON log verification

The engine uses isolated deterministic Mulberry32 PRNG streams keyed by `(seed, leg, seat, orderIndex, botId)` and computes a canonical 64-bit FNV-1a digest (`fullHash`, displayed as uppercase 8-character `logHash`) over the rules, orders, bids, winners, capacities, and totals. Importing a tampered JSON log triggers an immediate hash mismatch warning.

## License

MIT — see [LICENSE](./LICENSE).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
