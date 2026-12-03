const resources = ["Dřevo", "Cihla", "Vlna", "Obilí", "Kámen"];
const buildings = [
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

let players;
let selectedPlayer;
let openingRoll = true;
let mode;
let offer;

function buildingIcon(id) {
  return `<span class="building-shape building-${id}" aria-hidden="true"></span>`;
}

function cardList(cards) {
  return cards.length ? cards.map((name) => `<li>${name}</li>`).join("") : "<li>Žádné</li>";
}

function renderPlayer() {
  const player = players[selectedPlayer];
  byId("resource-cards").innerHTML = resources.map((name, index) => (
    `<li><span>${name}</span><strong>${player.hand[index]}</strong></li>`
  )).join("");
  byId("face-down-cards").innerHTML = cardList(Array(player.hiddenCards).fill("Karta"));
  byId("played-cards").innerHTML = cardList(player.playedCards);
  byId("stock-list").innerHTML = buildings.map(({ id, label }) => (
    `<div><dt>${buildingIcon(id)}${label}</dt><dd>${player.stock[id]}</dd></div>`
  )).join("");
  byId("score-number").textContent = player.points;
  byId("player-dice").hidden = selectedPlayer !== 0 || !openingRoll;
}

function renderPayment(player, label) {
  paymentField.hidden = false;
  byId("payment-label").textContent = label;
  paymentCards.innerHTML = resources.flatMap((name, index) => (
    Array.from({ length: player.hand[index] }, (_, card) => (
      `<label class="payment-card">
        <input type="checkbox" name="payment" value="${index}" aria-label="${name}, karta ${card + 1}">
        <span>${name}</span>
      </label>`
    ))
  )).join("") || "<p>Hráč nemá žádné suroviny.</p>";
}

function updateSubmit() {
  const hasPayment = Boolean(paymentCards.querySelector("input:checked"));
  buildChoices.disabled = mode !== "build" || !hasPayment;
  const item = buildChoices.querySelector("input:checked");
  submit.disabled = !hasPayment || (mode === "build" && (!item || item.disabled));
}

function openAction(nextMode) {
  mode = nextMode;
  offer = undefined;
  title.textContent = mode === "build" ? "Stavět" : "Obchodovat";
  partnerField.hidden = mode !== "trade";
  tradeSummary.hidden = true;
  paymentField.hidden = true;
  paymentCards.replaceChildren();
  buildChoices.hidden = mode !== "build";
  submit.textContent = mode === "build" ? "Potvrdit" : "Odeslat nabídku";

  const player = players[selectedPlayer];
  if (mode === "build") {
    renderPayment(player, "Které suroviny chceš utratit?");
    byId("build-items").innerHTML = [
      ...buildings.map(({ id, name }) => (
        `<label>
          <input type="radio" name="building" value="${id}" ${player.stock[id] === 0 ? "disabled" : ""}>
          ${buildingIcon(id)}<span>${name} (${player.stock[id]})</span>
        </label>`
      )),
      '<label><input type="radio" name="building" value="action"><span>Akční karta</span></label>',
    ].join("");
  } else {
    partner.replaceChildren(new Option("Vyber hráče", ""));
    players.forEach(({ name }, index) => {
      if (index !== selectedPlayer) partner.add(new Option(name, index));
    });
  }

  updateSubmit();
  dialog.showModal();
  (mode === "build" ? paymentCards.querySelector("input") : partner)?.focus();
}

function finishAction(message) {
  renderPlayer();
  dialog.close();
  status.textContent = message;
}

document.addEventListener("room-player", ({ detail }) => {
  selectedPlayer = detail.slot;
  openingRoll = true;
  players = samplePlayers.map((player, index) => ({
    ...player,
    hand: [...player.hand],
    name: detail.players[index],
    stock: Object.fromEntries(buildings.map(({ id, count }) => [id, count])),
  }));
  status.textContent = "Stavění a obchod jsou zatím ukázka na tomto zařízení.";
  renderPlayer();
});

byId("roll-dice").addEventListener("click", () => {
  const first = 1 + Math.floor(Math.random() * 6);
  const second = 1 + Math.floor(Math.random() * 6);
  openingRoll = false;
  renderPlayer();
  status.textContent = `Padlo ${first} a ${second} (celkem ${first + second}).`;
  byId("open-trade").focus();
});

byId("open-build").addEventListener("click", () => openAction("build"));
byId("open-trade").addEventListener("click", () => openAction("trade"));
byId("cancel-action").addEventListener("click", () => dialog.close());

form.addEventListener("change", (event) => {
  if (event.target === partner) {
    paymentCards.replaceChildren();
    paymentField.hidden = true;
    if (partner.value !== "") {
      renderPayment(players[selectedPlayer], "Které suroviny nabízíš?");
    }
  }
  updateSubmit();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (submit.disabled) return;

  const data = new FormData(form);
  const payment = resources.map(() => 0);
  for (const card of data.getAll("payment")) payment[Number(card)] += 1;
  const sender = players[selectedPlayer];

  if (mode === "build") {
    const item = data.get("building");
    sender.hand = sender.hand.map((count, index) => count - payment[index]);
    if (item === "action") {
      sender.hiddenCards += 1;
      finishAction("Akční karta přidána mezi zakryté karty.");
    } else {
      sender.stock[item] -= 1;
      finishAction("Stavba potvrzena a odečtena ze zásoby.");
    }
    return;
  }

  if (mode === "trade") {
    mode = "reply";
    offer = { recipient: players[Number(partner.value)], payment };
    title.textContent = `${offer.recipient.name} odpovídá na nabídku`;
    partnerField.hidden = true;
    tradeSummary.hidden = false;
    const offeredCards = resources.flatMap((name, index) => (
      payment[index] ? [`${payment[index]}× ${name}`] : []
    ));
    tradeSummary.textContent = `${sender.name} nabízí ${offeredCards.join(", ")}.`;
    renderPayment(offer.recipient, "Které suroviny nabízíš na oplátku?");
    submit.textContent = "Odeslat a vyměnit";
    updateSubmit();
    paymentCards.querySelector("input")?.focus();
    return;
  }

  const recipient = offer.recipient;
  sender.hand = sender.hand.map((count, index) => count - offer.payment[index] + payment[index]);
  recipient.hand = recipient.hand.map((count, index) => count - payment[index] + offer.payment[index]);
  finishAction(`Výměna dokončena. ${sender.name} a ${recipient.name.toLowerCase()} dostali nové suroviny.`);
});
