export const resources = ["Dřevo", "Cihla", "Vlna", "Obilí", "Kámen"];
export const buildings = [
  { id: "road", name: "Cesta", label: "Cesty", count: 15 },
  { id: "village", name: "Vesnice", label: "Vesnice", count: 5 },
  { id: "city", name: "Město", label: "Města", count: 4 },
];

const samplePlayers = [
  { hand: [3, 2, 1, 2, 1], points: 5, hiddenCards: 2, playedCards: ["Výprava"] },
  { hand: [1, 0, 1, 0, 1], points: 2, hiddenCards: 1, playedCards: [] },
  { hand: [2, 2, 0, 1, 2], points: 3, hiddenCards: 0, playedCards: ["Výprava", "Zásobování"] },
  { hand: [0, 1, 0, 1, 0], points: 1, hiddenCards: 0, playedCards: [] },
];

const cardNames = ["Výprava", "Zásobování"];
const playsPerTurn = 2;

export function createGame(round) {
  return {
    round,
    turn: 0,
    turnNumber: 1,
    roll: null,
    recentRolls: [],
    playsLeft: playsPerTurn,
    trades: [],
    lastTrade: null,
    nextTradeId: 1,
    players: samplePlayers.map((player) => ({
      ...player,
      hand: [...player.hand],
      playedCards: [...player.playedCards],
      stock: Object.fromEntries(buildings.map(({ id, count }) => [id, count])),
    })),
  };
}

export function gameView(game, slot) {
  const { round, turn, turnNumber, roll, recentRolls, playsLeft } = game;
  const player = game.players[slot];
  const lastTrade = game.lastTrade;
  return {
    round,
    turn,
    turnNumber,
    roll: roll ? { dice: [...roll.dice], at: roll.at } : null,
    recentRolls: recentRolls.map((result) => ({ ...result, dice: [...result.dice] })),
    players: game.players.map(({ hand, playedCards }) => ({
      resourceCount: hand.reduce((total, count) => total + count, 0),
      playedCards: [...playedCards],
    })),
    own: player ? {
      hand: [...player.hand],
      points: player.points,
      hiddenCards: player.hiddenCards,
      playedCards: [...player.playedCards],
      stock: { ...player.stock },
    } : null,
    playsLeft,
    trades: game.trades
      .filter(({ from, to }) => from === slot || to === slot)
      .map((trade) => ({ ...trade, payment: [...trade.payment] })),
    lastTrade: lastTrade && (lastTrade.from === slot || lastTrade.to === slot) ? { ...lastTrade } : null,
  };
}

function canPay(hand, payment) {
  return hand.every((count, index) => count >= payment[index]);
}

function validatePayment(hand, payment) {
  if (!Array.isArray(payment) || payment.length !== resources.length ||
      !resources.every((_, index) => Number.isSafeInteger(payment[index]) && payment[index] >= 0) ||
      !payment.some((count) => count > 0)) {
    throw new Error("Vyber alespoň jednu surovinu.");
  }
  if (!canPay(hand, payment)) throw new Error("Na tuto platbu nemáš dost surovin.");
}

function removeUnaffordableOffers(game) {
  game.trades = game.trades.filter(({ from, payment }) => canPay(game.players[from].hand, payment));
}

function findTrade(game, slot, id) {
  const trade = game.trades.find((offer) => offer.id === id);
  if (!trade || (trade.from !== slot && trade.to !== slot)) {
    throw new Error("Tato nabídka už není dostupná.");
  }
  return trade;
}

function removeTrade(game, trade) {
  game.trades.splice(game.trades.indexOf(trade), 1);
}

function acceptTrade(game, slot, action) {
  const trade = findTrade(game, slot, action.id);
  if (trade.to !== slot) throw new Error("Nabídku může přijmout jen oslovený hráč.");

  const sender = game.players[trade.from];
  const receiver = game.players[trade.to];
  if (!canPay(sender.hand, trade.payment)) throw new Error("Nabídka už není dostupná.");
  validatePayment(receiver.hand, action.payment);

  for (const [index, offered] of trade.payment.entries()) {
    const difference = offered - action.payment[index];
    sender.hand[index] -= difference;
    receiver.hand[index] += difference;
  }
  game.lastTrade = { id: trade.id, from: trade.from, to: trade.to };
  removeTrade(game, trade);
  removeUnaffordableOffers(game);
}

function rollDice(game, random) {
  if (game.roll) throw new Error("V tomto tahu už padly kostky.");
  const dice = [1 + Math.floor(random() * 6), 1 + Math.floor(random() * 6)];
  game.roll = { dice, at: Date.now(), turn: game.turn, turnNumber: game.turnNumber };
  game.recentRolls.push(game.roll);
  if (game.recentRolls.length > 16) game.recentRolls.shift();
  for (const { hand } of game.players) {
    const draw = random();
    const reward = draw < 0.2 ? 0 : draw < 0.7 ? 1 : 2;
    for (let card = 0; card < reward; card++) {
      hand[Math.floor(random() * resources.length)]++;
    }
  }
}

function build(game, player, action) {
  const { item, payment } = action;
  if (item !== "action") {
    if (!buildings.some(({ id }) => id === item)) throw new Error("Vyber platnou stavbu.");
    if (player.stock[item] === 0) throw new Error("Tato stavba už není v zásobě.");
  }
  validatePayment(player.hand, payment);
  for (const [index, count] of payment.entries()) player.hand[index] -= count;
  if (item === "action") player.hiddenCards++;
  else player.stock[item]--;
  removeUnaffordableOffers(game);
}

function offerTrade(game, slot, action) {
  const { to, payment } = action;
  if (!Number.isInteger(to) || !game.players[to] || to === slot) {
    throw new Error("Vyber jiného hráče pro obchod.");
  }
  validatePayment(game.players[slot].hand, payment);
  game.trades.push({ id: game.nextTradeId++, from: slot, to, payment: [...payment] });
}

export function applyGameAction(game, slot, action, random = Math.random) {
  const player = Number.isInteger(slot) ? game.players[slot] : null;
  if (!player) throw new Error("Herní akci může provést jen hráč.");
  if (action?.round !== game.round || action?.turnNumber !== game.turnNumber) {
    throw new Error("Tato akce už nepatří do aktuálního tahu.");
  }
  if (action.type === "accept-trade") {
    acceptTrade(game, slot, action);
    return;
  }
  if (action.type === "cancel-trade") {
    removeTrade(game, findTrade(game, slot, action.id));
    return;
  }
  if (game.turn !== slot) throw new Error("Teď je na tahu jiný hráč.");
  if (action.type === "roll") {
    rollDice(game, random);
    return;
  }
  if (!game.roll) throw new Error("Nejdřív hoď kostkami.");

  switch (action.type) {
    case "pass":
      game.turn = (game.turn + 1) % game.players.length;
      game.turnNumber++;
      game.roll = null;
      game.playsLeft = playsPerTurn;
      game.trades = [];
      break;
    case "build":
      build(game, player, action);
      break;
    case "play-card":
      if (game.playsLeft === 0) throw new Error("V tomto tahu už byly zahrány dvě karty.");
      if (player.hiddenCards === 0) throw new Error("Nemáš žádnou akční kartu.");
      player.hiddenCards--;
      player.playedCards.push(cardNames[player.playedCards.length % cardNames.length]);
      game.playsLeft--;
      break;
    case "offer-trade":
      offerTrade(game, slot, action);
      break;
    default:
      throw new Error("Neznámá herní akce.");
  }
}
