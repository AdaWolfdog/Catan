import { buildings, resources, actionCost } from "./game.js";
import { edges, vertices, terrainResources } from "./board.js";
import { gameRolls, playerColors, renderDice, renderMap } from "./map-view.js";

const byId = (id) => document.getElementById(id);
const dialog = byId("action-dialog");
const form = byId("action-form");
const fields = byId("action-fields");
const dialogError = byId("action-error");
const dialogSubmit = byId("submit-action");
const buildSelect = byId("site-select");
const status = byId("player-status");
let state;
let change;
let selection;
let dialogAction;
let context;
let sending = false;
let tradeKey;
let tradeClock;
let serverClockOffset = 0;
const retryIds = new Map();

function node(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

function button(label, click) {
  const item = node("button", label);
  item.type = "button";
  item.addEventListener("click", click);
  return item;
}

function offer(amounts) {
  return amounts?.map((count, i) => count ? `${count}× ${resources[i]}` : "").filter(Boolean).join(", ") || "—";
}

async function send(type, data = {}, feedback = status) {
  const { round, turnNumber } = state.game;
  if (sending) return false;
  const action = { type, round, turnNumber, ...data };
  const key = JSON.stringify(action);
  const requestId = retryIds.get(key) ??
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) => word.toString(16)).join("-");
  sending = true;
  try {
    const accepted = await change({ ...action, requestId }, feedback);
    if (accepted) retryIds.delete(key);
    else retryIds.set(key, requestId);
    return accepted;
  } finally {
    sending = false;
  }
}

function openDialog(title, label, action) {
  byId("dialog-title").textContent = title;
  fields.replaceChildren();
  dialogError.textContent = "";
  dialogSubmit.textContent = label;
  dialogSubmit.disabled = false;
  dialogAction = action;
  if (!dialog.open) dialog.showModal();
}

function selectField(label, options) {
  const wrap = node("label", label);
  const select = node("select", "");
  select.required = true;
  for (const [value, name] of options) select.append(new Option(name, value));
  wrap.append(select);
  fields.append(wrap);
  return select;
}

function amountsDialog(title, type, data, required) {
  const { hand } = state.game.own;
  let inputs;
  openDialog(title, "Potvrdit", () => {
    const amounts = inputs.map((input) => input.valueAsNumber);
    if (required !== undefined && amounts.reduce((sum, count) => sum + count, 0) !== required) {
      dialogError.textContent = `Vyber přesně ${required} karet.`;
      return false;
    }
    return send(type, { ...data, amounts }, dialogError);
  });
  const group = node("div", "");
  group.className = "amount-grid";
  inputs = hand.map((count, i) => {
    const label = node("label", `${resources[i]} (máš ${count})`);
    const input = node("input", "");
    input.type = "number";
    input.min = 0;
    input.max = count;
    input.step = 1;
    input.value = 0;
    input.required = true;
    label.append(input);
    group.append(label);
    return input;
  });
  fields.append(group);
  inputs[0].focus();
}

function startTrade() {
  let target;
  openDialog("Obchodovat s hráčem", "Oslovit", () => send("trade-start", { to: Number(target.value) }, dialogError));
  target = selectField("Spoluhráč", state.players.flatMap((name, slot) => (
    name && slot !== state.slot ? [[slot, name]] : []
  )));
  target.focus();
}

function bankTrade() {
  const { hand, rates } = state.game.own;
  let give;
  let take;
  openDialog("Směna s bankou", "Směnit", () => send("bank-trade", { give: Number(give.value), take: Number(take.value) }, dialogError));
  give = selectField("Odevzdat", resources.flatMap((name, i) => (
    hand[i] >= rates[i] ? [[i, `${rates[i]}× ${name}`]] : []
  )));
  take = selectField("Získat", []);
  function update() {
    take.replaceChildren(...resources.flatMap((name, i) => (
      i === Number(give.value) ? [] : [new Option(`1× ${name}`, i)]
    )));
  }
  give.addEventListener("change", update);
  update();
  give.focus();
}

function updateTradeClock() {
  const timers = byId("trade-list").querySelectorAll("[data-deadline]");
  const now = performance.now() + serverClockOffset;
  let active = false;
  for (const timer of timers) {
    const seconds = Math.max(0, Math.ceil((Number(timer.dataset.deadline) - now) / 1000));
    const label = seconds ? `Zbývá ${seconds} s` : "Čas pro vrácení uplynul";
    if (timer.textContent !== label) timer.textContent = label;
    const undo = timer.previousElementSibling;
    if (undo.disabled !== (seconds === 0)) undo.disabled = seconds === 0;
    active ||= seconds > 0;
  }
  if (!active && tradeClock !== undefined) {
    clearInterval(tradeClock);
    tradeClock = undefined;
  }
}

function renderTrades() {
  const { trades } = state.game;
  byId("trade-inbox").hidden = trades.length === 0;
  const key = JSON.stringify([trades, state.players]);
  if (key === tradeKey) return;
  tradeKey = key;
  byId("trade-list").replaceChildren(...trades.map((trade) => {
    const row = node("li", "");
    const counterpart = state.players[trade.from === state.slot ? trade.to : trade.from];
    const { id } = trade;
    if (trade.status === "reversible") {
      row.append(node("p", `Obchod s hráčem ${counterpart} · odevzdáno ${offer(trade.mine)}, získáno ${offer(trade.theirs)}`));
      const timer = node("small", "");
      timer.dataset.deadline = trade.deadline;
      const undo = button("Vrátit směnu", () => send("trade-undo", { id }));
      row.append(undo, timer);
    } else {
      row.append(node("p", `Obchod s hráčem ${counterpart} · ${trade.submitted ? "čekáš na spoluhráče" : "vyber své suroviny"}`));
      if (!trade.submitted) row.append(button("Vybrat suroviny", () => amountsDialog("Suroviny, které nabídneš", "trade-submit", { id })));
      row.append(button("Zrušit obchod", () => send("trade-cancel", { id })));
    }
    return row;
  }));
  if (tradeClock === undefined && trades.some(({ status }) => status === "reversible")) {
    tradeClock = window.setInterval(updateTradeClock, 250);
  }
  updateTradeClock();
}

function siteLabel(item, site) {
  const terrain = (index) => {
    const tile = state.board.tiles[index];
    const number = state.board.numbers[index];
    return number == null ? tile : `${terrainResources[tile]} ${number}`;
  };
  const tiles = item === "road" ? vertices[edges[site][0]].tiles.filter((tile) => vertices[edges[site][1]].tiles.includes(tile)) :
    vertices[site].tiles;
  const name = buildings.find(({ id }) => id === item).name;
  return `${name} ${site + 1} · ${tiles.map(terrain).join(" / ")}`;
}

function freeRoadSites() {
  const { own, lots, roads } = state.game;
  if (!selection.roads.length) return own.freeRoads ?? own.sites.road;
  const added = new Set(selection.roads);
  return edges.flatMap(([a, b], site) => {
    if (roads[site] != null || added.has(site)) return [];
    return [a, b].some((vertex) => {
      const lot = lots[vertex];
      if (lot) return lot.owner === state.slot;
      return vertices[vertex].edges.some((edge) => roads[edge] === state.slot || added.has(edge));
    }) ? [site] : [];
  });
}

function selectedSites() {
  if (!selection) return [];
  return selection.card ? freeRoadSites() : state.game.own.sites[selection.item];
}

async function chooseSite(site) {
  if (sending || !selectedSites().includes(site)) return;
  if (selection.card) {
    const { card, roads } = selection;
    if (roads.length) {
      if (await send("play-card", { card, roads: [...roads, site] })) selection = undefined;
    } else {
      roads.push(site);
      if (state.game.own.stock.road === 1 || selectedSites().length === 0) {
        if (await send("play-card", { card, roads })) selection = undefined;
        else roads.pop();
      }
    }
  } else if (await send("build", { item: selection.item, site })) {
    selection = undefined;
  }
  renderBuild();
}

function renderBuild() {
  const { game, slot } = state;
  const { own, setup, phase, turn } = game;
  const canBuild = phase === "actions" && turn === slot;
  const setupItem = phase === "setup" && turn === slot ? setup.item : null;
  if (setupItem) selection = { item: setupItem };
  if (!canBuild && !setupItem) selection = undefined;
  const toolbar = byId("build-toolbar");
  toolbar.hidden = !canBuild;
  toolbar.replaceChildren(...(canBuild ? buildings.map(({ id, name, cost }) => {
    const control = button(`${name} · ${offer(cost)}`, () => {
      selection = { item: id };
      renderBuild();
      buildSelect.focus();
    });
    control.disabled = !own.sites[id].length;
    control.setAttribute("aria-pressed", String(selection?.item === id && !selection?.card));
    return control;
  }) : []));
  const sites = selectedSites();
  const map = byId("player-map");
  const label = selection ? (site) => siteLabel(selection.item, site) : null;
  renderMap(map, state, selection ? { item: selection.item, sites, label, choose: chooseSite, selected: selection.roads } : null);
  const prev = buildSelect.value;
  buildSelect.replaceChildren(...sites.map((site) => new Option(label(site), site)));
  if (sites.some((site) => String(site) === prev)) buildSelect.value = prev;
  byId("site-form").hidden = sites.length === 0;
  byId("cancel-build").hidden = Boolean(setupItem);
  byId("confirm-site").textContent = selection?.card ? "Vybrat cestu" : "Postavit";
  byId("build-status").textContent = setupItem ? `Umísti ${setupItem === "road" ? "cestu" : "vesnici"} (${setup.number}. kolo zakládání).` :
    selection?.card ? `Vyber ${selection.roads.length + 1}. cestu.` :
    selection ? "Vyber zvýrazněné místo na mapě nebo v seznamu." : "";
}

function playCard(card) {
  if (card.type === "roads") {
    selection = { item: "road", card: card.id, roads: [] };
    renderBuild();
    buildSelect.focus();
    return;
  }
  if (card.type === "knight") {
    send("play-card", { card: card.id });
    return;
  }
  const opts = resources.map((name, i) => [i, name]);
  let first;
  let second;
  openDialog(card.name, "Zahrát kartu", () => send("play-card", {
    card: card.id,
    picks: second ? [Number(first.value), Number(second.value)] : [Number(first.value)],
  }, dialogError));
  first = selectField("Surovina", opts);
  if (card.type === "invention") second = selectField("Druhá surovina", opts);
  first.focus();
}

function renderCards() {
  const { own, players } = state.game;
  const hidden = own.cards.map((card) => {
    const item = node("li", "");
    if (card.playable && (card.type !== "roads" || own.freeRoads.length)) item.append(button(card.name, () => playCard(card)));
    else item.textContent = card.name;
    return item;
  });
  byId("face-down-cards").replaceChildren(...(hidden.length ? hidden : [node("li", "Žádné")]));
  const played = players[state.slot].playedCards;
  byId("played-cards").replaceChildren(...(played.length ? played : ["Žádné"]).map((label) => node("li", label)));
}

export function resetGame() {
  state = undefined;
  selection = undefined;
  tradeKey = undefined;
  context = undefined;
  retryIds.clear();
  byId("trade-inbox").hidden = true;
  byId("trade-list").replaceChildren();
  updateTradeClock();
  status.textContent = "";
  if (dialog.open) dialog.close();
}

export function renderGame(next, applyChange) {
  const { game, players, slot } = next;
  const previous = state?.game;
  state = next;
  change = applyChange;
  const { own, turn, phase, initiative, evaluation } = game;
  serverClockOffset = (game.serverTime ?? Date.now()) - performance.now();
  const current = JSON.stringify([game.round, game.turnNumber, phase]);
  if (current !== context) {
    context = current;
    retryIds.clear();
    selection = undefined;
    if (dialog.open) dialog.close();
  }
  if (!previous || previous.round !== game.round) status.textContent = "";
  byId("room-player-title").style.setProperty("--piece", playerColors[slot]);
  const yours = turn === slot;
  const canAct = phase === "actions" && yours;
  const canRoll = phase === "roll" && yours;
  const canInitiative = phase === "initiative" && initiative.eligible.includes(slot);
  const canDiscard = phase === "discard" && own.discardCount > 0;
  const winners = evaluation?.winners?.map((winner) => players[winner]).join(", ");
  byId("player-turn").textContent = phase === "initiative" ?
    (canInitiative ? "Hoď kostkami o pořadí." : "Čeká se na hody o pořadí.") :
    phase === "finished" ? `Výsledek · ${winners}` :
    phase === "tie" ? `Remíza · ${winners}` :
    phase === "discard" ? (canDiscard ? `Odlož ${own.discardCount} surovin.` : "Čeká se na odložení surovin.") :
    yours ? "Jsi na tahu." : `Na tahu je ${players[turn]}.`;
  const rolls = gameRolls(game);
  renderDice(byId("player-roll"), rolls, players);
  byId("player-dice").hidden = !rolls.length && !canRoll && !canInitiative;
  byId("roll-dice").hidden = !canRoll && !canInitiative;
  byId("roll-dice").textContent = canInitiative ? "Hodit o pořadí" : "Hodit dvěma kostkami";
  document.querySelector(".player-controls").hidden = !canAct && !canDiscard && !own.canRequestEvaluation;
  byId("open-trade").hidden = !canAct;
  byId("open-bank").hidden = !canAct;
  byId("open-bank").disabled = !own.hand.some((count, i) => count >= own.rates[i]);
  byId("end-turn").hidden = !canAct;
  byId("discard").hidden = !canDiscard;
  byId("request-evaluation").hidden = !own.canRequestEvaluation;
  byId("buy-card").hidden = !canAct;
  byId("buy-card").disabled = !own.canBuyCard;
  byId("buy-card").textContent = `Koupit akční kartu · ${offer(actionCost)}`;

  byId("resource-cards").replaceChildren(...resources.map((name, index) => {
    const item = node("li", "");
    item.append(node("span", name), node("strong", own.hand[index]));
    return item;
  }));
  byId("stock-list").replaceChildren(...buildings.map(({ id, label }) => {
    const item = node("div", "");
    const dt = node("dt", label);
    const icon = node("span", "");
    icon.className = `building-shape building-${id}`;
    icon.setAttribute("aria-hidden", true);
    dt.prepend(icon);
    item.append(dt, node("dd", own.stock[id]));
    return item;
  }));
  byId("score-number").textContent = own.points;
  const breakdown = byId("score-breakdown");
  breakdown.hidden = phase !== "finished" && phase !== "tie" && !game.players.some(player => player?.revealedPoints);
  if (!breakdown.hidden) {
    breakdown.replaceChildren(...game.players.flatMap((player, owner) => {
      if (!player) return [];
      const cards = player.revealedPoints ? ` · Bod × ${player.revealedPoints}` : "";
      return [node("li", `${players[owner]} · ${player.points} b.${cards}`)];
    }));
  }
  renderCards();
  renderTrades();
  renderBuild();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending || !dialogAction) return;
  dialogSubmit.disabled = true;
  try {
    if (await dialogAction() && dialog.open) dialog.close();
  } finally {
    dialogSubmit.disabled = false;
  }
});
byId("cancel-action").addEventListener("click", () => dialog.close());
byId("roll-dice").addEventListener("click", () => send(state.game.phase === "initiative" ? "initiative-roll" : "roll"));
byId("open-trade").addEventListener("click", startTrade);
byId("open-bank").addEventListener("click", bankTrade);
byId("end-turn").addEventListener("click", () => send("pass"));
byId("discard").addEventListener("click", () => amountsDialog("Odlož suroviny", "discard", {}, state.game.own.discardCount));
byId("buy-card").addEventListener("click", () => send("buy-card"));
byId("request-evaluation").addEventListener("click", () => send("request-evaluation"));
byId("site-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (buildSelect.value !== "") chooseSite(Number(buildSelect.value));
});
byId("cancel-build").addEventListener("click", () => {
  selection = undefined;
  renderBuild();
  byId("build-toolbar").querySelector("button:not(:disabled)")?.focus();
});
