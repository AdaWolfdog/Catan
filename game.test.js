import test from "node:test";
import assert from "node:assert/strict";
import { edges, generateBoard, terrainResources, vertices } from "./board.js";
import { actionCost, applyGameAction, buildings, createGame, gameView, resources } from "./game.js";

function seeded(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function dice(total) {
  const first = Math.max(1, total - 6);
  const values = [(first - 0.5) / 6, (total - first - 0.5) / 6];
  return () => values.shift() ?? 0.5;
}

function play(game, slot, type, data = {}, { now = 1_000 + game.revision, random = seeded(91), host = false } = {}) {
  applyGameAction(game, slot, { type, round: game.round, turnNumber: game.state.turnNumber, ...data }, random, now, host);
}

function view(game, slot) {
  return gameView(game, slot, 1_000 + game.revision);
}

function hands(game, entries) {
  entries.forEach((amounts, slot) => {
    game.state.players[slot].hand = amounts.flatMap((amount, resource) => Array.from({ length: amount }, (_, index) => ({
      id: `test-${slot}-${resource}-${index}`, resource, origins: [],
    })));
  });
}

function setupGame(slots = [0, 1, 2]) {
  const game = createGame(1, generateBoard(seeded(19)), slots, seeded(21));
  slots.forEach((slot, index) => play(game, slot, "initiative-roll", {}, { random: dice(12 - index) }));
  completeSetup(game);
  return game;
}

function completeSetup(game) {
  while (game.state.phase === "setup") {
    const { turn } = game.state;
    const { setup: { item }, own } = view(game, turn);
    const site = own.sites[item][0];
    assert.notEqual(site, undefined);
    play(game, turn, "build", { item, site });
  }
}

function openTrade(game, from, to, outgoing, incoming, at) {
  play(game, from, "trade-start", { to }, { now: at });
  const id = view(game, from).trades.at(-1).id;
  play(game, from, "trade-submit", { id, amounts: outgoing }, { now: at + 1 });
  play(game, to, "trade-submit", { id, amounts: incoming }, { now: at + 2 });
  return id;
}

const noCards = [0, 0, 0, 0, 0];

test("four players reroll just the tied group and place two villages in reverse order", () => {
  const game = createGame(1, generateBoard(seeded(19)), [0, 1, 2, 3], seeded(21));
  [11, 8, 8, 4].forEach((total, slot) => play(game, slot, "initiative-roll", {}, { random: dice(total) }));
  assert.deepEqual(view(game, 0).initiative.eligible, [1, 2]);
  play(game, 1, "initiative-roll", {}, { random: dice(12) });
  play(game, 2, "initiative-roll", {}, { random: dice(2) });
  assert.deepEqual(view(game, 0).order, [0, 1, 2, 3]);
  const seen = [];
  while (game.state.phase === "setup") {
    const { turn } = game.state;
    const { setup, own } = view(game, turn);
    const site = own.sites[setup.item][0];
    if (setup.item === "village") seen.push(turn);
    play(game, turn, "build", { item: setup.item, site });
    if (setup.item === "village") {
      const expected = noCards.slice();
      for (const tile of vertices[site].tiles) {
        const resource = resources.indexOf(terrainResources[game.board.tiles[tile]]);
        if (setup.number === 2 && resource >= 0) expected[resource]++;
      }
      assert.deepEqual(view(game, turn).own.hand, expected);
    }
  }
  assert.deepEqual(seen, [0, 1, 2, 3, 3, 2, 1, 0]);
  assert.equal(game.state.phase, "roll");
  assert.equal(game.state.turn, 0);
});

test("production applies to every owner and city yields twice the village amount", () => {
  const game = setupGame([0, 2, 3]);
  const a = game.state.lots.findIndex(lot => lot?.owner === 0);
  const tile = vertices[a].tiles.find(index => game.board.numbers[index] !== null);
  const roll = game.board.numbers[tile];
  const resource = resources.indexOf(terrainResources[game.board.tiles[tile]]);
  const adjacent = game.state.lots.findIndex((lot, vertex) => lot?.owner !== 0 &&
    lot && vertices[vertex].tiles.some(index => game.board.numbers[index] === roll));
  game.state.lots[a].kind = "city";
  const before = game.state.players.map(player => player?.hand.length);
  play(game, 0, "roll", {}, { random: dice(roll) });
  assert.equal(game.state.roll.total, roll);
  assert.ok(view(game, 0).own.hand[resource] >= 2);
  if (adjacent >= 0) {
    const owner = game.state.lots[adjacent].owner;
    assert.ok(game.state.players[owner].hand.length > before[owner]);
  }
});

test("seven holds all regular actions until every qualifying player discards", () => {
  const game = setupGame();
  hands(game, [[9, 0, 0, 0, 0], [8, 0, 0, 0, 0], [7, 0, 0, 0, 0]]);
  play(game, 0, "roll", {}, { random: dice(7) });
  assert.deepEqual(view(game, 0).discardPending, [0, 1]);
  assert.equal(view(game, 0).own.discardCount, 4);
  assert.equal(view(game, 2).own.discardCount, 0);
  assert.throws(() => play(game, 0, "pass"), /předchozí fázi/);
  assert.throws(() => play(game, 1, "discard", { amounts: [3, 0, 0, 0, 0] }), /právě 4/);
  play(game, 1, "discard", { amounts: [4, 0, 0, 0, 0] });
  assert.equal(game.state.phase, "discard");
  play(game, 0, "discard", { amounts: [4, 0, 0, 0, 0] });
  assert.equal(game.state.phase, "actions");
  assert.equal(view(game, 0).own.hand[0], 5);
});

test("a private unilateral exchange can be undone across turns with dependent trades and no independent loss", () => {
  const game = setupGame();
  play(game, 0, "roll", {}, { random: dice(7) });
  hands(game, [[0, 1, 0, 0, 0], [2, 0, 0, 2, 3], [0, 0, 0, 0, 1]]);
  play(game, 0, "trade-start", { to: 1 }, { now: 2_000 });
  const id = view(game, 0).trades[0].id;
  play(game, 1, "trade-submit", { id, amounts: [2, 0, 0, 0, 0] }, { now: 2_001 });
  assert.equal("theirs" in view(game, 0).trades[0], false);
  assert.deepEqual(view(game, 2).trades, []);
  play(game, 0, "trade-submit", { id, amounts: noCards }, { now: 2_002 });
  assert.deepEqual(view(game, 0).trades[0].theirs, [2, 0, 0, 0, 0]);
  const road = view(game, 0).own.sites.road[0];
  play(game, 0, "build", { item: "road", site: road }, { now: 2_003 });
  const downstream = openTrade(game, 0, 2, [1, 0, 0, 0, 0], [0, 0, 0, 0, 1], 2_004);
  assert.equal(view(game, 2).trades[0].id, downstream);
  play(game, 0, "pass", {}, { now: 2_007 });
  play(game, 1, "roll", {}, { now: 2_008, random: dice(7) });
  const city = view(game, 1).own.sites.city[0];
  play(game, 1, "build", { item: "city", site: city }, { now: 2_009 });
  play(game, 1, "trade-undo", { id }, { now: 2_010 });

  assert.equal(game.state.roads[road], null);
  assert.equal(game.state.lots[city].kind, "city");
  assert.deepEqual(view(game, 0).own.hand, [0, 1, 0, 0, 0]);
  assert.deepEqual(view(game, 1).own.hand, [2, 0, 0, 0, 0]);
  assert.deepEqual(view(game, 2).own.hand, [0, 0, 0, 0, 1]);
  assert.deepEqual(view(game, 2).trades, []);
  assert.throws(() => play(game, 0, "trade-undo", { id }), /nedostupný|dostupný/);
});

test("definitive resources are spent first and a canceled draw is returned", () => {
  const game = setupGame();
  play(game, 0, "roll", {}, { random: dice(7) });
  hands(game, [[1, 1, 1, 1, 0], [1, 0, 0, 0, 1], noCards]);
  const id = openTrade(game, 0, 1, noCards, [1, 0, 0, 0, 1], 2_000);
  const road = view(game, 0).own.sites.road[0];
  play(game, 0, "build", { item: "road", site: road }, { now: 2_003 });
  assert.equal(view(game, 0).deckCount, 24);
  play(game, 0, "buy-card", {}, { now: 2_004 });
  assert.equal(view(game, 0).deckCount, 23);
  assert.equal(view(game, 0).own.cards[0].playable, false);
  play(game, 0, "trade-undo", { id }, { now: 2_005 });
  assert.equal(game.state.roads[road], 0);
  assert.deepEqual(view(game, 0).own.hand, [0, 0, 1, 1, 0]);
  assert.equal(view(game, 0).deckCount, 24);
  assert.deepEqual(view(game, 0).own.cards, []);
});

test("the trade deadline is exclusive, and host evaluation closes trades and exposes points", () => {
  const game = setupGame();
  play(game, 0, "roll", {}, { random: dice(7) });
  hands(game, [noCards, [1, 0, 0, 0, 0], noCards]);
  let trade = openTrade(game, 0, 1, noCards, [1, 0, 0, 0, 0], 2_000);
  assert.throws(() => play(game, 1, "trade-undo", { id: trade }, { now: 22_002 }), /Lhůta/);
  trade = openTrade(game, 0, 1, [1, 0, 0, 0, 0], noCards, 22_004);
  game.state.players[0].revealedPoints = 7;
  game.state.players[0].cards.push({ id: "point-1", type: "point", turn: 1 });
  assert.equal(view(game, 0).own.points, 9);
  assert.equal(view(game, 0).own.canRequestEvaluation, true);
  play(game, 0, "request-evaluation", {}, { now: 22_007 });
  assert.equal(view(game, 2).evaluation.available, false);
  assert.equal(gameView(game, -1, 22_007, true).evaluation.requested, true);
  play(game, -1, "evaluate", {}, { now: 22_008, host: true });
  assert.equal(game.state.phase, "finished");
  assert.deepEqual(view(game, 1).evaluation.winners, [0]);
  assert.equal(view(game, 1).players[0].points, 10);
  assert.throws(() => play(game, 1, "trade-undo", { id: trade }, { now: 22_009 }), /uzavřené/);
});

test("the third player can win after a tied evaluation", () => {
  const game = setupGame();
  play(game, 0, "roll", {}, { random: dice(7) });
  game.state.players[0].revealedPoints = 10;
  game.state.players[1].revealedPoints = 10;
  game.state.players[2].revealedPoints = 9;
  play(game, -1, "evaluate", {}, { host: true });
  assert.equal(game.state.phase, "tie");
  assert.deepEqual(view(game, 2).evaluation.winners, [0, 1]);
  play(game, -1, "resolve-tie", { continue: true }, { host: true });
  assert.equal(view(game, -1).evaluation.available, false);
  play(game, 0, "pass");
  play(game, 1, "roll", {}, { random: dice(7) });
  play(game, 1, "pass");
  play(game, 2, "roll", {}, { random: dice(7) });
  game.state.players[2].knights = 2;
  game.state.players[2].cards.push({ id: "knight-1", type: "knight", turn: 1 });
  play(game, 2, "play-card", { card: "knight-1" });
  assert.equal(view(game, 2).players[2].points, 13);
  assert.equal(view(game, -1).evaluation.available, true);
  play(game, -1, "evaluate", {}, { host: true });
  assert.deepEqual(view(game, 0).evaluation.winners, [2]);
});

test("a complete game can reach evaluation with ordinary production and actions", () => {
  const game = setupGame();
  for (let turn = 0; turn < 300 && !view(game, -1).evaluation.available; turn++) {
    const owner = game.state.turn;
    const candidateNumbers = game.state.lots.flatMap((lot, vertex) => lot?.owner === 0
      ? vertices[vertex].tiles.map(tile => game.board.numbers[tile]).filter(Boolean) : []);
    const number = candidateNumbers[Math.floor(turn / 3) % candidateNumbers.length];
    play(game, owner, "roll", {}, { random: dice(number) });
    if (owner === 0) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const { own } = view(game, 0);
        const plan = own.sites.city.length ? "city" : own.sites.village.length ? "village" :
          own.sites.road.length ? "road" : null;
        if (plan) {
          play(game, 0, "build", { item: plan, site: own.sites[plan][0] });
        } else if (own.canBuyCard) {
          play(game, 0, "buy-card");
        } else {
          const needed = [buildings[2].cost, buildings[1].cost, buildings[0].cost, actionCost][attempt % 4];
          const receive = own.hand.findIndex((count, index) => count < needed[index]);
          const give = own.hand.findIndex((count, index) => index !== receive && count >= own.rates[index] + needed[index]);
          if (give < 0 || receive < 0) break;
          play(game, 0, "bank-trade", { give, take: receive });
        }
        if (view(game, -1).evaluation.available) break;
      }
    }
    if (!view(game, -1).evaluation.available) play(game, owner, "pass");
  }
  assert.equal(view(game, -1).evaluation.available, true);
  play(game, -1, "evaluate", {}, { host: true });
  assert.equal(game.state.phase, "finished");
  assert.deepEqual(view(game, 1).evaluation.winners, [0]);
});

test("successive undos do not reopen cancelled trades kept in the checkpoint", () => {
  const game = setupGame();
  play(game, 0, "roll", {}, { random: dice(7) });
  hands(game, [noCards, [1, 0, 0, 0, 0], [0, 1, 0, 0, 0]]);
  const first = openTrade(game, 0, 1, noCards, [1, 0, 0, 0, 0], 2_000);
  const second = openTrade(game, 0, 2, noCards, [0, 1, 0, 0, 0], 2_004);
  play(game, 0, "trade-undo", { id: first }, { now: 2_008 });
  assert.deepEqual(view(game, 0).own.hand, [0, 1, 0, 0, 0]);
  play(game, 2, "trade-undo", { id: second }, { now: 2_009 });
  assert.deepEqual(view(game, 0).own.hand, noCards);
  assert.deepEqual(game.state.trades, []);
  assert.equal(game.checkpoint, null);
});

test("invention can grant the same resource twice, monopoly takes all, and the turn limit is two", () => {
  const game = setupGame();
  play(game, 0, "roll", {}, { random: dice(7) });
  play(game, 0, "pass");
  play(game, 1, "roll", {}, { random: dice(7) });
  hands(game, [[0, 0, 3, 0, 0], noCards, [0, 0, 2, 0, 0]]);
  game.state.players[1].cards.push(
    { id: "invention-1", type: "invention", turn: 1 },
    { id: "monopoly-1", type: "monopoly", turn: 1 },
    { id: "knight-1", type: "knight", turn: 1 },
  );
  play(game, 1, "play-card", { card: "invention-1", picks: [2, 2], requestId: "attempt-one" });
  play(game, 1, "play-card", { card: "invention-1", picks: [2, 2], requestId: "attempt-one" });
  assert.equal(view(game, 1).own.hand[2], 2);
  play(game, 1, "play-card", { card: "monopoly-1", picks: [2] });
  assert.equal(view(game, 1).own.hand[2], 7);
  assert.equal(view(game, 0).own.hand[2], 0);
  assert.equal(view(game, 2).own.hand[2], 0);
  assert.throws(() => play(game, 1, "play-card", { card: "knight-1" }), /nemůžeš/);
});
