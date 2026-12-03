import { buildings, resources } from "./game.js";

const byId = (id) => document.getElementById(id);
const dialog = byId("action-dialog");
const form = byId("action-form");
const title = byId("dialog-title");
const partnerField = byId("trade-partner-field");
const partner = byId("trade-partner");
const tradeSummary = byId("trade-summary");
const paymentField = byId("payment-field");
const paymentCards = byId("payment-cards");
const buildChoices = byId("build-choices");
const submit = byId("submit-action");
const status = byId("player-status");
const actionError = byId("action-error");
const cancel = byId("cancel-action");

let state;
let change;
let mode;
let replyId;
let tradeKey;
let submitting = false;

function buildingIcon(id) {
  return `<span class="building-shape building-${id}" aria-hidden="true"></span>`;
}

function cardList(cards) {
  return cards.length ? cards.map((name) => `<li>${name}</li>`).join("") : "<li>Žádné</li>";
}

function describePayment(payment) {
  return resources.flatMap((name, index) => (
    payment[index] ? [`${payment[index]}× ${name}`] : []
  )).join(", ");
}

function makeButton(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

function renderTrades() {
  const { trades } = state.game;
  const key = JSON.stringify(trades);
  byId("trade-inbox").hidden = trades.length === 0;
  if (key === tradeKey) return;
  tradeKey = key;

  byId("trade-list").replaceChildren(...trades.map((trade) => {
    const row = document.createElement("li");
    const text = document.createElement("p");
    const incoming = trade.to === state.slot;
    text.textContent = incoming
      ? `${state.players[trade.from]} nabízí ${describePayment(trade.payment)}.`
      : `Nabízíš hráči ${state.players[trade.to]} ${describePayment(trade.payment)}.`;
    row.append(text);
    if (incoming) {
      row.append(makeButton("Odpovědět", () => openAction("reply", trade)));
    }
    const label = incoming ? "Odmítnout" : "Stáhnout";
    row.append(makeButton(label, () => sendAction("cancel-trade", { id: trade.id })));
    return row;
  }));
}

export function resetGame() {
  state = undefined;
  tradeKey = undefined;
  byId("trade-inbox").hidden = true;
  byId("trade-list").replaceChildren();
  status.textContent = "";
  if (dialog.open) dialog.close();
}

export function renderGame(next, applyChange) {
  const previous = state?.game;
  state = next;
  change = applyChange;
  const { game, slot } = state;
  const { own, turn, roll, playsLeft } = game;
  if (!previous || previous.round !== game.round) status.textContent = "";
  if (dialog.open && (
    previous?.round !== game.round || previous?.turnNumber !== game.turnNumber ||
    (mode === "reply" && !game.trades.some(({ id }) => id === replyId))
  )) {
    dialog.close();
  } else if (dialog.open && !submitting && !paymentField.hidden &&
      previous?.own.hand.some((count, index) => count !== own.hand[index])) {
    refreshPayment();
  }

  byId("resource-cards").innerHTML = resources.map((name, index) => (
    `<li><span>${name}</span><strong>${own.hand[index]}</strong></li>`
  )).join("");
  byId("face-down-cards").innerHTML = cardList(Array(own.hiddenCards).fill("Karta"));
  byId("played-cards").innerHTML = cardList(own.playedCards);
  byId("stock-list").innerHTML = buildings.map(({ id, label }) => (
    `<div><dt>${buildingIcon(id)}${label}</dt><dd>${own.stock[id]}</dd></div>`
  )).join("");
  byId("score-number").textContent = own.points;

  const yours = turn === slot;
  const canAct = yours && Boolean(roll);
  byId("player-turn").textContent = yours ? "Jsi na tahu." : `Na tahu je ${state.players[turn]}.`;
  byId("player-dice").hidden = !yours || Boolean(roll);
  document.querySelector(".player-controls").hidden = !canAct;
  const play = byId("play-card");
  play.disabled = !playsLeft || !own.hiddenCards;
  play.textContent = `Vyložit akční kartu (${Math.min(playsLeft, own.hiddenCards)})`;
  renderTrades();

  const trade = game.lastTrade;
  if (trade && (previous?.round !== game.round || previous?.lastTrade?.id !== trade.id)) {
    const counterpart = trade.from === slot ? trade.to : trade.from;
    status.textContent = `Výměna s hráčem ${state.players[counterpart]} dokončena.`;
  }
}

function renderPayment(label) {
  paymentField.hidden = false;
  byId("payment-label").textContent = label;
  const player = state.game.own;
  paymentCards.innerHTML = resources.flatMap((name, index) => (
    Array.from({ length: player.hand[index] }, (_, card) => (
      `<label class="payment-card">
        <input type="checkbox" name="payment" value="${index}" aria-label="${name}, karta ${card + 1}">
        <span>${name}</span>
      </label>`
    ))
  )).join("") || "<p>Hráč nemá žádné suroviny.</p>";
}

function selectedPayment() {
  const payment = resources.map(() => 0);
  for (const card of paymentCards.querySelectorAll("input:checked")) {
    payment[Number(card.value)] += 1;
  }
  return payment;
}

function refreshPayment() {
  const remaining = selectedPayment();
  const refocus = paymentCards.contains(document.activeElement);
  renderPayment(byId("payment-label").textContent);
  for (const card of paymentCards.querySelectorAll("input")) {
    const index = Number(card.value);
    if (remaining[index] > 0) {
      card.checked = true;
      remaining[index] -= 1;
    }
  }
  if (refocus) paymentCards.querySelector("input")?.focus();
  if (remaining.some(Boolean)) actionError.textContent = "Zásoby se změnily. Zkontroluj výběr surovin.";
  updateSubmit();
}

function updateSubmit() {
  const hasPayment = Boolean(paymentCards.querySelector("input:checked"));
  buildChoices.disabled = mode !== "build" || !hasPayment;
  const item = buildChoices.querySelector("input:checked");
  submit.disabled = !hasPayment || (mode === "build" && (!item || item.disabled));
}

function openAction(nextMode, trade) {
  if (submitting) return;
  mode = nextMode;
  replyId = trade?.id;
  actionError.textContent = "";
  partnerField.hidden = mode !== "trade";
  tradeSummary.hidden = mode !== "reply";
  paymentField.hidden = true;
  paymentCards.replaceChildren();
  buildChoices.hidden = mode !== "build";

  const { own } = state.game;
  if (mode === "build") {
    title.textContent = "Stavět";
    submit.textContent = "Potvrdit";
    renderPayment("Které suroviny chceš utratit?");
    byId("build-items").innerHTML = [
      ...buildings.map(({ id, name }) => (
        `<label>
          <input type="radio" name="building" value="${id}" ${own.stock[id] === 0 ? "disabled" : ""}>
          ${buildingIcon(id)}<span>${name} (${own.stock[id]})</span>
        </label>`
      )),
      '<label><input type="radio" name="building" value="action"><span>Akční karta</span></label>',
    ].join("");
  } else if (mode === "trade") {
    title.textContent = "Obchodovat";
    submit.textContent = "Odeslat nabídku";
    partner.replaceChildren(new Option("Vyber hráče", ""));
    state.players.forEach((name, index) => {
      if (index !== state.slot) partner.add(new Option(name, index));
    });
  } else {
    title.textContent = "Odpovědět na nabídku";
    submit.textContent = "Odeslat a vyměnit";
    tradeSummary.textContent = `${state.players[trade.from]} nabízí ${describePayment(trade.payment)}.`;
    renderPayment("Které suroviny nabízíš na oplátku?");
  }

  updateSubmit();
  dialog.showModal();
  (mode === "trade" ? partner : paymentCards.querySelector("input"))?.focus();
}

async function sendAction(type, data = {}, feedback) {
  const { round, turnNumber } = state.game;
  return change({ type, round, turnNumber, ...data }, feedback);
}

byId("roll-dice").addEventListener("click", async () => {
  if (await sendAction("roll")) {
    const total = state.game.roll.dice.reduce((sum, die) => sum + die, 0);
    status.textContent = `Padlo ${total}. Suroviny byly rozdány.`;
    byId("open-trade").focus();
  }
});
byId("end-turn").addEventListener("click", async () => {
  if (await sendAction("pass")) status.textContent = `Tah převzal hráč ${state.players[state.game.turn]}.`;
});
byId("play-card").addEventListener("click", async () => {
  if (await sendAction("play-card")) status.textContent = "Akční karta je vyložená.";
});
byId("open-build").addEventListener("click", () => openAction("build"));
byId("open-trade").addEventListener("click", () => openAction("trade"));
cancel.addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", (event) => {
  if (submitting) event.preventDefault();
});

form.addEventListener("change", (event) => {
  if (event.target === partner) {
    paymentCards.replaceChildren();
    paymentField.hidden = true;
    if (partner.value !== "") renderPayment("Které suroviny nabízíš?");
  }
  updateSubmit();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled || submitting) return;

  const data = new FormData(form);
  const payment = selectedPayment();

  submitting = true;
  submit.disabled = true;
  cancel.disabled = true;
  try {
    let success;
    if (mode === "build") {
      const item = data.get("building");
      success = await sendAction("build", { item, payment }, actionError);
      if (success) status.textContent = item === "action"
        ? "Přibyla jedna zakrytá akční karta."
        : "Stavba byla odečtena ze zásoby.";
    } else if (mode === "trade") {
      success = await sendAction("offer-trade", { to: Number(partner.value), payment }, actionError);
      if (success) status.textContent = "Nabídka byla odeslaná.";
    } else {
      success = await sendAction("accept-trade", { id: replyId, payment }, actionError);
    }
    if (success && dialog.open) dialog.close();
  } finally {
    submitting = false;
    cancel.disabled = false;
    updateSubmit();
  }
});
