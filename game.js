import { edges, terrainResources, tileEdges, tileVertices, vertices } from "./board.js";
import { awardHolder, longestRoute, publicScore } from "./scoring.js";

export const resources = ["Dřevo", "Cihla", "Vlna", "Obilí", "Kámen"];
export const buildings = [
  { id: "road", name: "Cesta", label: "Cesty", count: 15, cost: [1, 1, 0, 0, 0] },
  { id: "village", name: "Vesnice", label: "Vesnice", count: 5, cost: [1, 1, 1, 1, 0] },
  { id: "city", name: "Město", label: "Města", count: 4, cost: [0, 0, 0, 2, 3] },
];
export const actionCost = [0, 0, 1, 1, 1];
const cards = [
  { type: "roads", name: "Stavba silnic", count: 2 },
  { type: "monopoly", name: "Monopol", count: 2 },
  { type: "invention", name: "Vynález", count: 2 },
  { type: "point", name: "Bod", count: 5 },
  { type: "knight", name: "Rytíř", count: 13 },
];
const cardNames = Object.fromEntries(cards.map(({ type, name }) => [type, name]));
const awardThreshold = 10;
const tradeGrace = 20_000;
const emptyHand = () => resources.map(() => 0);
const resourceIndex = (index) => Number.isInteger(index) && index >= 0 && index < resources.length;

function shuffle(values, random) {
  for (let index = values.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [values[index], values[other]] = [values[other], values[index]];
  }
  return values;
}

export function createGame(round, board, slots, random = Math.random) {
  const deck = cards.flatMap(({ type, count }) => Array.from({ length: count }, (_, index) => ({
    id: `${type}-${index + 1}`, type,
  })));
  const state = {
    phase: "initiative",
    turn: null,
    turnNumber: 0,
    order: [],
    groups: [slots.slice()],
    initiativeRolls: [],
    setupIndex: 0,
    setupItem: "village",
    roll: null,
    recentRolls: [],
    lots: vertices.map(() => null),
    roads: edges.map(() => null),
    players: Array.from({ length: 4 }, (_, slot) => slots.includes(slot) ? {
      hand: [], cards: [], playedCards: [], knights: 0, revealedPoints: 0,
      stock: Object.fromEntries(buildings.map(({ id, count }) => [id, count])),
    } : null),
    playedThisTurn: 0,
    deck: shuffle(deck, random),
    discard: {},
    trades: [],
    awards: { road: null, army: null },
    dismissed: [0, 0, 0, 0],
    requested: [],
    winners: [],
    tiedAt: null,
  };
  return { round, board, revision: 0, state, checkpoint: null, journal: [], requests: {} };
}

class RuleError extends Error {}

function reject(message) {
  throw new RuleError(message);
}

function totals(hand) {
  const counts = emptyHand();
  for (const token of hand) counts[token.resource]++;
  return counts;
}

function covers(hand, amounts) {
  return amounts.every((count, index) => count <= hand[index]);
}

function validateAmounts(amounts) {
  if (!Array.isArray(amounts) || amounts.length !== resources.length ||
      !resources.every((_, index) => Number.isSafeInteger(amounts[index]) && amounts[index] >= 0)) {
    reject("Vyber platný počet surovin.");
  }
}

function eligibility(state) {
  return state.groups.filter(group => group.length > 1).flat()
    .filter(slot => !state.initiativeRolls.some(result => result.slot === slot && result.current));
}

function playOrder(state) {
  return [...state.order, ...state.order.slice().reverse()];
}

function otherEnd(edge, vertex) {
  const [first, second] = edges[edge];
  return first === vertex ? second : first;
}

function canBuildVillage(state, slot, vertex, free) {
  return Number.isInteger(vertex) && state.lots[vertex] === null &&
    vertices[vertex].edges.every(edge => state.lots[otherEnd(edge, vertex)] === null) &&
    (free || vertices[vertex].edges.some(edge => state.roads[edge] === slot));
}

function canBuildRoad(state, slot, edge) {
  return Number.isInteger(edge) && state.roads[edge] === null &&
    edges[edge].some(vertex => {
      const lot = state.lots[vertex];
      return lot ? lot.owner === slot : vertices[vertex].edges.some(other => state.roads[other] === slot);
    });
}

function canBuildCity(state, slot, vertex) {
  const lot = state.lots[vertex];
  return Number.isInteger(vertex) && lot?.owner === slot && lot.kind === "village";
}

function canBuild(state, slot, item, site, free) {
  switch (item) {
    case "road": return canBuildRoad(state, slot, site);
    case "village": return canBuildVillage(state, slot, site, free);
    case "city": return canBuildCity(state, slot, site);
    default: return false;
  }
}

function bankRates(board, state, slot) {
  const rates = resources.map(() => 4);
  for (const { tile, edge, resource } of board.ports) {
    if (!edges[tileEdges[tile][edge]].some(vertex => state.lots[vertex]?.owner === slot)) continue;
    if (resource === null) rates.forEach((rate, index) => { rates[index] = Math.min(rate, 3); });
    else rates[resources.indexOf(resource)] = 2;
  }
  return rates;
}

function activeTrades(state, now) {
  return state.trades.filter(trade => trade.status === "reversible" && now < trade.deadline);
}

function scores(state) {
  return state.players.map((player, slot) => player ? publicScore(state, slot) : null);
}

function privatelyEligible(state, slot) {
  const player = state.players[slot];
  const points = publicScore(state, slot);
  const target = state.tiedAt === null ? awardThreshold : state.tiedAt + 1;
  const total = points + player.cards.filter(({ type }) => type === "point").length;
  return points < target && total >= target && !state.requested.includes(slot);
}

function publicMilestone(state) {
  const counts = scores(state);
  if (state.tiedAt === null) {
    return counts.some((points, slot) => points >= awardThreshold && points > state.dismissed[slot]);
  }
  const maximum = Math.max(...counts);
  return maximum > state.tiedAt && counts.filter(points => points === maximum).length === 1 &&
    counts.some((points, slot) => points === maximum && points > state.dismissed[slot]);
}

function stillRequested(state, slot) {
  const player = state.players[slot];
  const target = state.tiedAt === null ? awardThreshold : state.tiedAt + 1;
  return publicScore(state, slot) + player.cards.filter(({ type }) => type === "point").length >= target;
}

function evaluationAvailable(state) {
  return ["roll", "actions", "discard"].includes(state.phase) &&
    (publicMilestone(state) || state.requested.some(slot => stillRequested(state, slot)));
}

export function gameView(game, slot, now = Date.now(), host = false) {
  const { state, board } = game;
  const { phase, turn, turnNumber, order, lots, roads, roll, recentRolls, awards, winners, tiedAt } = state;
  const player = state.players[slot];
  const yourTurn = turn === slot;
  const actions = phase === "actions" && yourTurn;
  const setup = phase === "setup" ? {
    item: state.setupItem, number: state.setupIndex < state.order.length ? 1 : 2,
  } : null;
  const hand = player ? totals(player.hand) : null;
  const sites = Object.fromEntries(buildings.map(({ id, cost }) => [
    id, player?.stock[id] && yourTurn && (setup ? setup.item === id : actions && covers(hand, cost))
      ? (id === "road" ? edges : vertices).flatMap((_, site) => (
        canBuild(state, slot, id, site, Boolean(setup)) ? [site] : []
      )) : [],
  ]));
  const trades = state.trades.flatMap(trade => {
    if ((trade.from !== slot && trade.to !== slot) ||
        (trade.status === "reversible" && now >= trade.deadline)) return [];
    const other = trade.from === slot ? trade.to : trade.from;
    const view = { id: trade.id, from: trade.from, to: trade.to, status: trade.status };
    if (trade.status === "selecting") {
      return [{ ...view, submitted: Object.hasOwn(trade.joins, slot) }];
    }
    return [{ ...view, deadline: trade.deadline, mine: trade.joins[slot].slice(), theirs: trade.joins[other].slice() }];
  });
  return {
    round: game.round, revision: game.revision, serverTime: now, phase, turn, turnNumber, order: order.slice(),
    initiative: { eligible: phase === "initiative" ? eligibility(state) : [], rolls: structuredClone(state.initiativeRolls) },
    setup, roll: structuredClone(roll), recentRolls: structuredClone(recentRolls),
    lots: structuredClone(lots), roads: roads.slice(), awards: { ...awards }, deckCount: state.deck.length,
    players: state.players.map((entry, owner) => entry ? {
      points: publicScore(state, owner), revealedPoints: entry.revealedPoints,
      resourceCount: entry.hand.length, playedCards: entry.playedCards.slice(),
    } : null),
    discardPending: Object.keys(state.discard).map(Number),
    trades,
    evaluation: {
      available: host ? evaluationAvailable(state) : ["roll", "actions", "discard"].includes(phase) && publicMilestone(state),
      requested: host && state.requested.some(owner => stillRequested(state, owner)),
      winners: winners.slice(), tiedAt,
    },
    own: player ? {
      hand, stock: { ...player.stock }, sites,
      freeRoads: actions && player.stock.road ? edges.flatMap((_, edge) => (
        canBuildRoad(state, slot, edge) ? [edge] : []
      )) : [],
      cards: player.cards.map(({ id, type, turn: boughtOn }) => ({
        id, type, name: cardNames[type],
        playable: actions && type !== "point" && boughtOn < turnNumber && state.playedThisTurn < 2,
      })),
      rates: bankRates(board, state, slot),
      canBuyCard: actions && Boolean(state.deck.length) && covers(hand, actionCost),
      discardCount: state.discard[slot] ?? 0,
      points: publicScore(state, slot),
      canRequestEvaluation: ["roll", "actions", "discard"].includes(phase) && privatelyEligible(state, slot),
    } : null,
  };
}

function rollValue(event, random) {
  event.dice ??= [1 + Math.floor(random() * 6), 1 + Math.floor(random() * 6)];
  return { dice: event.dice, total: event.dice[0] + event.dice[1], at: event.now };
}

function initiativeRoll(state, event, random) {
  const { slot } = event;
  if (!eligibility(state).includes(slot)) reject("Teď už se rozstřelu neúčastníš.");
  state.initiativeRolls.push({ slot, ...rollValue(event, random), current: true });
  const groupIndex = state.groups.findIndex(group => group.includes(slot));
  const group = state.groups[groupIndex];
  const rolls = state.initiativeRolls.filter(roll => roll.current && group.includes(roll.slot));
  if (rolls.length !== group.length) return;
  const byTotal = [...new Set(rolls.map(roll => roll.total))].sort((first, second) => second - first);
  state.groups.splice(groupIndex, 1, ...byTotal.map(total => (
    rolls.filter(roll => roll.total === total).map(roll => roll.slot)
  )));
  rolls.forEach(roll => { roll.current = false; });
  if (state.groups.every(group => group.length === 1)) {
    state.order = state.groups.flat();
    state.turn = state.order[0];
    state.phase = "setup";
  }
}

function addResource(player, event, key, resource, origins = []) {
  player.hand.push({ id: `${event.id}:${key}`, resource, origins });
}

function takeResources(state, event, player, key, amounts) {
  const hand = player.hand;
  let payment;
  if (Object.hasOwn(event.payments, key)) {
    payment = event.payments[key].map(id => hand.find(token => token.id === id));
    if (payment.some(token => !token) || totals(payment).some((count, index) => count !== amounts[index])) {
      reject("Suroviny z této akce už nejsou dostupné.");
    }
  } else {
    if (!covers(totals(hand), amounts)) reject("Nemáš dost surovin.");
    const provisional = new Set(activeTrades(state, event.now).map(trade => trade.id));
    const ordered = hand.slice().sort((first, second) => (
      Number(first.origins.some(id => provisional.has(id))) - Number(second.origins.some(id => provisional.has(id)))
    ));
    const remaining = amounts.slice();
    payment = ordered.filter(token => {
      if (!remaining[token.resource]) return false;
      remaining[token.resource]--;
      return true;
    });
    event.payments[key] = payment.map(token => token.id);
  }
  const removed = new Set(payment.map(token => token.id));
  player.hand = hand.filter(token => !removed.has(token.id));
  return payment;
}

function originsOf(tokens) {
  return [...new Set(tokens.flatMap(token => token.origins))];
}

function setAwards(state, changedRoutes = false) {
  if (changedRoutes) {
    state.awards.road = awardHolder(state.awards.road, state.players.map((player, slot) => (
      player ? longestRoute(state.roads, state.lots, slot) : null
    )), 5);
  }
  state.awards.army = awardHolder(state.awards.army, state.players.map(player => player?.knights ?? null), 3);
}

function place(board, state, event, item, site, free = false) {
  const { slot } = event;
  const player = state.players[slot];
  const building = buildings.find(spec => spec.id === item);
  if (!building || !player.stock[item]) reject("Tato stavba už není v zásobě.");
  if (!canBuild(state, slot, item, site, free)) reject("Na vybraném místě tato stavba není možná.");
  if (!free) takeResources(state, event, player, "building", building.cost);
  player.stock[item]--;
  if (item === "road") state.roads[site] = slot;
  else {
    state.lots[site] = { owner: slot, kind: item };
    if (item === "city") player.stock.village++;
    if (free && state.setupIndex >= state.order.length) {
      for (const tile of vertices[site].tiles) {
        const resource = resources.indexOf(terrainResources[board.tiles[tile]]);
        if (resource !== -1) addResource(player, event, `start-${tile}`, resource);
      }
    }
  }
  setAwards(state, item !== "city");
}

function setupBuild(board, state, event) {
  const { item, site } = event.action;
  if (item !== state.setupItem) reject("Nejdřív umísti vesnici a potom cestu.");
  place(board, state, event, item, site, true);
  if (item === "village") {
    state.setupItem = "road";
    return;
  }
  state.setupIndex++;
  state.setupItem = "village";
  const next = playOrder(state)[state.setupIndex];
  if (next === undefined) {
    state.phase = "roll";
    state.turnNumber = 1;
    state.turn = state.order[0];
  } else state.turn = next;
}

function regularRoll(board, state, event, random) {
  const roll = { ...rollValue(event, random), turn: event.slot, turnNumber: state.turnNumber };
  state.roll = roll;
  state.recentRolls.push(roll);
  if (state.recentRolls.length > 16) state.recentRolls.shift();
  if (roll.total === 7) {
    state.discard = Object.fromEntries(state.players.flatMap((player, slot) => (
      player?.hand.length > 7 ? [[slot, Math.floor(player.hand.length / 2)]] : []
    )));
    state.phase = Object.keys(state.discard).length ? "discard" : "actions";
    return;
  }
  board.numbers.forEach((number, tile) => {
    if (number !== roll.total) return;
    const resource = resources.indexOf(terrainResources[board.tiles[tile]]);
    for (const vertex of tileVertices[tile]) {
      const lot = state.lots[vertex];
      if (!lot) continue;
      const player = state.players[lot.owner];
      addResource(player, event, `tile-${tile}-lot-${vertex}-0`, resource);
      if (lot.kind === "city") addResource(player, event, `tile-${tile}-lot-${vertex}-1`, resource);
    }
  });
  state.phase = "actions";
}

function discard(state, event) {
  const { slot, action: { amounts } } = event;
  const required = state.discard[slot];
  if (state.phase !== "discard" || !required) reject("Nemáš žádné karty k odevzdání.");
  validateAmounts(amounts);
  if (amounts.reduce((sum, count) => sum + count, 0) !== required) reject(`Odevzdej právě ${required} karet surovin.`);
  takeResources(state, event, state.players[slot], "discard", amounts);
  delete state.discard[slot];
  if (!Object.keys(state.discard).length) state.phase = "actions";
}

function bankTrade(board, state, event) {
  const { slot, action: { give, take } } = event;
  if (!resourceIndex(give) || !resourceIndex(take) || give === take) reject("Vyber dvě různé suroviny.");
  const payment = emptyHand();
  payment[give] = bankRates(board, state, slot)[give];
  const player = state.players[slot];
  const used = takeResources(state, event, player, "bank", payment);
  addResource(player, event, "bank", take, originsOf(used));
}

function startTrade(state, event) {
  const { slot, action: { to } } = event;
  if (!Number.isInteger(to) || !state.players[to] || to === slot) reject("Vyber jiného hráče.");
  state.trades.push({ id: event.id, from: slot, to, status: "selecting", joins: {} });
}

function findTrade(state, id, slot) {
  const found = state.trades.find(trade => trade.id === id && (trade.from === slot || trade.to === slot));
  if (!found) reject("Tento obchod už není dostupný.");
  return found;
}

function submitTrade(state, event) {
  const { slot, action: { id, amounts } } = event;
  const trade = findTrade(state, id, slot);
  if (state.phase !== "actions" || trade.status !== "selecting" || Object.hasOwn(trade.joins, slot)) {
    reject("Výběr pro tento obchod už je uzavřený.");
  }
  validateAmounts(amounts);
  if (!covers(totals(state.players[slot].hand), amounts)) reject("Některé z vybraných karet už nemáš.");
  trade.joins[slot] = amounts.slice();
  if (!Object.hasOwn(trade.joins, trade.from) || !Object.hasOwn(trade.joins, trade.to)) return;
  const outgoing = takeResources(state, event, state.players[trade.from], "offer-from", trade.joins[trade.from]);
  const incoming = takeResources(state, event, state.players[trade.to], "offer-to", trade.joins[trade.to]);
  const origins = [...new Set([trade.id, ...originsOf([...outgoing, ...incoming])])];
  outgoing.forEach(({ resource }, index) => addResource(state.players[trade.to], event, `from-${index}`, resource, origins));
  incoming.forEach(({ resource }, index) => addResource(state.players[trade.from], event, `to-${index}`, resource, origins));
  trade.status = "reversible";
  trade.deadline = event.now + tradeGrace;
  event.completedTrade = trade.id;
}

function buyCard(state, event) {
  const player = state.players[event.slot];
  if (!state.deck.length) reject("Balíček akčních karet je prázdný.");
  const index = event.draw === undefined ? state.deck.length - 1 : state.deck.findIndex(card => card.id === event.draw);
  if (index < 0) reject("Získaná karta už v balíčku není.");
  takeResources(state, event, player, "card", actionCost);
  const [card] = state.deck.splice(index, 1);
  event.draw = card.id;
  player.cards.push({ ...card, turn: state.turnNumber });
}

function playCard(board, state, event) {
  const { slot, action } = event;
  const player = state.players[slot];
  const index = player.cards.findIndex(card => card.id === action.card && card.turn < state.turnNumber);
  const card = player.cards[index];
  if (state.playedThisTurn >= 2 || !card || card.type === "point") reject("Tuto kartu teď nemůžeš vyložit.");
  if (card.type === "roads") {
    if (!Array.isArray(action.roads) || action.roads.length < 1 || action.roads.length > 2) {
      reject("Vyber jednu nebo dvě cesty.");
    }
    for (const edge of action.roads) place(board, state, event, "road", edge, true);
    if (action.roads.length === 1 && player.stock.road && edges.some((_, edge) => canBuildRoad(state, slot, edge))) {
      reject("Ještě můžeš vybrat druhou cestu.");
    }
  } else if (card.type === "invention" || card.type === "monopoly") {
    const picks = action.picks;
    if (!Array.isArray(picks) || picks.length !== (card.type === "invention" ? 2 : 1) ||
        !Array.from(picks).every(resourceIndex)) reject("Vyber platné suroviny.");
    if (card.type === "invention") {
      picks.forEach((resource, position) => addResource(player, event, `invention-${position}`, resource));
    } else {
      state.players.forEach((other, owner) => {
        if (!other || owner === slot) return;
        const resource = picks[0];
        for (const token of other.hand.filter(entry => entry.resource === resource)) {
          addResource(player, event, `monopoly-${token.id}`, resource, token.origins);
        }
        other.hand = other.hand.filter(entry => entry.resource !== resource);
      });
    }
  } else {
    player.knights++;
    setAwards(state);
  }
  player.cards.splice(index, 1);
  player.playedCards.push(cardNames[card.type]);
  state.playedThisTurn++;
}

function pass(state) {
  state.trades = state.trades.filter(trade => trade.status === "reversible");
  state.turn = state.order[(state.order.indexOf(state.turn) + 1) % state.order.length];
  state.turnNumber++;
  state.roll = null;
  state.phase = "roll";
  state.playedThisTurn = 0;
}

function evaluate(state) {
  state.trades = [];
  state.requested = [];
  for (const player of state.players) {
    if (!player) continue;
    const points = player.cards.filter(card => card.type === "point").length;
    player.revealedPoints += points;
    player.cards = player.cards.filter(card => card.type !== "point");
  }
  const counts = scores(state);
  const maximum = Math.max(...counts);
  state.winners = counts.flatMap((points, slot) => points === maximum ? [slot] : []);
  if (state.winners.length > 1) {
    state.phaseBeforeTie = state.phase;
    state.phase = "tie";
    state.tiedAt = maximum;
  } else state.phase = "finished";
}

function hostAction(state, event) {
  const { action } = event;
  if (action.type === "resolve-tie" && state.phase === "tie" && typeof action.continue === "boolean") {
    if (action.continue) {
      state.phase = state.phaseBeforeTie;
      state.winners = [];
    } else state.phase = "finished";
    return;
  }
  if (!evaluationAvailable(state)) reject("Hra zatím není připravená k vyhodnocení.");
  if (action.type === "evaluate") evaluate(state);
  else if (action.type === "dismiss-evaluation") {
    state.dismissed = scores(state);
    state.requested = [];
  } else reject("Neplatná akce hostitele.");
}

function applyEvent(board, state, event, random) {
  const { action, slot } = event;
  state.trades = state.trades.filter(trade => trade.status === "selecting" || event.now < trade.deadline);
  if (event.shuffle) {
    shuffle(state.deck, () => {
      const index = event.shuffleIndex++;
      return event.shuffle[index];
    });
    return;
  }
  if (event.host) {
    hostAction(state, event);
    return;
  }
  if (["finished", "tie"].includes(state.phase)) reject("Herní akce jsou pozastavené.");
  if (action.type === "request-evaluation") {
    if (!["roll", "actions", "discard"].includes(state.phase) || !privatelyEligible(state, slot)) reject("Vyhodnocení zatím nelze požadovat.");
    state.requested.push(slot);
    return;
  }
  if (action.type === "initiative-roll" && state.phase === "initiative") {
    initiativeRoll(state, event, random);
    return;
  }
  if (action.type === "discard") {
    discard(state, event);
    return;
  }
  if (action.type === "trade-submit") {
    submitTrade(state, event);
    return;
  }
  if (action.type === "trade-cancel") {
    const trade = findTrade(state, action.id, slot);
    if (trade.status !== "selecting") reject("Dokončený obchod lze vrátit po dobu 20 sekund.");
    state.trades = state.trades.filter(item => item.id !== trade.id);
    return;
  }
  if (state.turn !== slot) reject("Teď je na tahu jiný hráč.");
  if (state.phase === "setup" && action.type === "build") {
    setupBuild(board, state, event);
    return;
  }
  if (state.phase === "roll" && action.type === "roll") {
    regularRoll(board, state, event, random);
    return;
  }
  if (state.phase !== "actions") reject("Nejdřív dokonči předchozí fázi tahu.");
  switch (action.type) {
    case "build": place(board, state, event, action.item, action.site); break;
    case "pass": pass(state); break;
    case "bank-trade": bankTrade(board, state, event); break;
    case "trade-start": startTrade(state, event); break;
    case "buy-card": buyCard(state, event); break;
    case "play-card": playCard(board, state, event); break;
    default: reject("Neznámá herní akce.");
  }
}

function removeDrafts(state, removedTrades) {
  state.trades = state.trades.filter(trade => !removedTrades.has(trade.id));
}

function referencesRemovedTrade(event, removedTrades) {
  if (event.action.type === "trade-start") return removedTrades.has(event.id);
  if (["trade-submit", "trade-cancel"].includes(event.action.type)) return removedTrades.has(event.action.id);
  return false;
}

function undoTrade(game, event, random) {
  const original = findTrade(game.state, event.action.id, event.slot);
  if (original.status !== "reversible" || event.now >= original.deadline) {
    reject("Lhůta na vrácení obchodu už skončila.");
  }
  const removedTrades = new Set([original.id]);
  let state = structuredClone(game.checkpoint);
  let journal = [];
  let refundCard = false;
  removeDrafts(state, removedTrades);

  // Replay uses the exact cards and dice from the accepted actions. A rule failure
  // removes an action that can no longer run without the cancelled transaction.
  for (const saved of game.journal) {
    if (referencesRemovedTrade(saved, removedTrades)) continue;
    const candidate = structuredClone(state);
    const attempt = structuredClone(saved);
    attempt.shuffleIndex = 0;
    delete attempt.completedTrade;
    try {
      if (!attempt.shuffle && !attempt.host && attempt.action.type !== "request-evaluation" &&
          attempt.action.turnNumber !== candidate.turnNumber) reject("Závislá akce patřila do jiného tahu.");
      applyEvent(game.board, candidate, attempt, random);
      if (saved.completedTrade !== attempt.completedTrade) reject("Závislá výměna už není úplná.");
      state = candidate;
      journal.push(saved);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      if (saved.completedTrade !== undefined) {
        removedTrades.add(saved.completedTrade);
        removeDrafts(state, removedTrades);
      }
      refundCard ||= saved.draw !== undefined;
    }
  }
  journal = journal.filter(saved => !referencesRemovedTrade(saved, removedTrades));
  if (refundCard) {
    event.shuffle = Array.from({ length: cards.reduce((sum, card) => sum + card.count, 0) }, random);
    event.shuffleIndex = 0;
    applyEvent(game.board, state, event, random);
    journal.push(event);
  }
  removeDrafts(state, removedTrades);
  removeDrafts(game.checkpoint, removedTrades);
  game.state = state;
  game.journal = journal;
}

export function applyGameAction(game, slot, action, random = Math.random, now = Date.now(), host = false) {
  const { state } = game;
  if (action?.round !== game.round) reject("Tato akce už nepatří do této partie.");
  if (!host && !state.players[slot]) reject("Herní akce je dostupná jen hráčům.");
  if (host && !["evaluate", "dismiss-evaluation", "resolve-tie"].includes(action.type)) {
    reject("Tato akce není dostupná hostiteli.");
  }
  const requestKey = typeof action.requestId === "string" && action.requestId.length <= 120
    ? `${slot}:${action.requestId}` : null;
  if (!host && requestKey && Object.hasOwn(game.requests, requestKey)) return;
  if (!host && !["trade-undo", "request-evaluation"].includes(action.type) && action.turnNumber !== state.turnNumber) {
    reject("Tato akce už nepatří do aktuálního tahu.");
  }
  const event = { id: game.revision + 1, slot, action: structuredClone(action), now, host, payments: {} };
  if (action.type === "trade-undo") {
    if (["finished", "tie"].includes(state.phase)) reject("Výměny jsou uzavřené.");
    undoTrade(game, event, random);
  } else {
    const next = structuredClone(state);
    applyEvent(game.board, next, event, random);
    if (activeTrades(next, now).length) {
      if (!activeTrades(state, now).length) {
        game.checkpoint = state;
        game.journal = [];
      }
      game.journal.push(event);
    }
    game.state = next;
  }
  if (!activeTrades(game.state, now).length) {
    game.checkpoint = null;
    game.journal = [];
  }
  if (!host && requestKey) {
    game.requests[requestKey] = event.id;
    for (const key of Object.keys(game.requests)) {
      if (game.requests[key] + 128 < event.id) delete game.requests[key];
    }
  }
  game.revision = event.id;
}
