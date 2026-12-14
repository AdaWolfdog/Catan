import { applyRoomAction, createRoom, roomView } from "./room.js";
import { gameRolls, playerColors, renderDice, renderMap } from "./map-view.js";

const storageKey = "herni-stul.room.v1";
const deviceKey = "herni-stul.device";
const page = document.body.dataset.roomPage;
const byId = (id) => document.getElementById(id);
const details = byId("room-details");
const errorMessage = byId("room-error");
const leaveLink = document.querySelector("[data-leave]");

let client;
let state;
let busy = false;
let refreshing = false;
let updateVersion = 0;
let hostMapSignature;
let connectionLost = false;
let playerKey;
let playerUI;
let flashRound;
let lastSeenRoll = 0;
const pendingFlashes = [];
let flashTimeout;

function snapshotKey(value) {
  return JSON.stringify(value, (key, entry) => key === "serverTime" ? undefined : entry);
}

function browserClient() {
  const id = sessionStorage.getItem(deviceKey) ?? (crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("-"));
  sessionStorage.setItem(deviceKey, id);
  const withRoomLock = (operation) => (
    navigator.locks ? navigator.locks.request(storageKey, operation) : operation()
  );
  const readRoom = () => {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return createRoom();

    const room = JSON.parse(saved);
    if (!room.stage) {
      const fresh = createRoom();
      fresh.host = room.host;
      fresh.players = room.players;
      localStorage.setItem(storageKey, JSON.stringify(fresh));
      return fresh;
    }
    return room;
  };
  return {
    demo: true,
    async get() {
      return withRoomLock(() => roomView(readRoom(), id));
    },
    async act(action) {
      return withRoomLock(() => {
        const room = readRoom();
        const view = applyRoomAction(room, id, action);
        localStorage.setItem(storageKey, JSON.stringify(room));
        return view;
      });
    },
    async reset() {
      await withRoomLock(() => localStorage.setItem(storageKey, JSON.stringify(createRoom())));
    },
  };
}

async function roomClient() {
  if (location.hostname.endsWith(".github.io")) return browserClient();

  const url = new URL("api/room", location.href);
  const probe = await fetch(url, { cache: "no-store" });
  if (probe.status === 404 || (probe.ok && !probe.headers.get("content-type")?.includes("application/json"))) return browserClient();
  if (!probe.ok) throw new Error("Herní server není dostupný.");

  return {
    demo: false,
    async get() {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("Herní server není dostupný.");
      return response.json();
    },
    async act(action) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    },
  };
}

function toggle(id, shown, enabled = true) {
  const button = byId(id);
  button.hidden = !shown;
  button.disabled = busy || !enabled;
}

function renderHost() {
  const { stage, game, players } = state;
  const ev = game?.evaluation;
  const initiative = game?.phase === "initiative";
  const tie = game?.phase === "tie";
  const finished = game?.phase === "finished";
  byId("room-host").hidden = false;
  toggle("room-start", stage === "lobby", state.ready);
  toggle("regenerate-map", stage === "preview");
  toggle("approve-map", stage === "preview");
  toggle("room-end", stage !== "lobby");
  byId("room-end").textContent = stage === "preview" ? "Zrušit náhled mapy" : "Ukončit hru";
  toggle("room-evaluate", Boolean(ev?.available));
  toggle("room-dismiss-evaluation", Boolean(ev?.available));
  byId("tie-controls").hidden = !tie;
  byId("open-player-tab").hidden = stage !== "lobby" || !client.demo;
  byId("room-turn").hidden = !game;
  byId("active-player").textContent = initiative ? "Hody o pořadí" :
    finished ? "Hra skončila" : tie ? "Remíza" :
    game?.phase === "discard" ? "Odkládání surovin" :
    game ? `Na tahu je ${players[game.turn]}` : "";

  const named = players.filter(Boolean).length;
  const winnerNames = ev?.winners?.map((slot) => players[slot]).join(", ");
  details.textContent = finished ? `${ev.winners.length === 1 ? "Vítěz" : "Výsledek remízy"} · ${winnerNames}` :
    tie ? `Shodný počet bodů (${ev.tiedAt}) · ${winnerNames}` :
    stage === "preview" ? "Zkontroluj mapu a schval ji, až budete připraveni." :
    ev?.requested ? "Hráč požádal o vyhodnocení." :
    ev?.available ? (ev.tiedAt === null
      ? "Bylo dosaženo hranice 10 bodů. Vyhodnoť hru nebo rozhodni o pokračování."
      : `Po remíze má vedoucí hráč více než ${ev.tiedAt} bodů. Vyhodnoť hru nebo rozhodni o pokračování.`) :
    stage === "lobby" ? `Pojmenovaní hráči · ${named} (ke hře jsou potřeba 3 až 4)` : "";
  byId("deck-count").textContent = game?.deckCount ?? "—";
  byId("host-order").textContent = game?.order?.length ? `Pořadí · ${game.order.map((slot) => players[slot]).join(" → ")}` : "";
  const visibleRolls = gameRolls(game);
  renderDice(byId("host-roll"), visibleRolls, players);

  document.querySelectorAll(".host-player").forEach((player, index) => {
    const name = players[index];
    const summary = game?.players[index];
    player.hidden = stage === "game" && !name;
    player.style.setProperty("--piece", playerColors[index]);
    player.classList.toggle("current-player", game?.turn === index && !finished);
    player.querySelector("h2").textContent = name || `Hráč ${index + 1}`;
    const hand = player.querySelector(".host-player-resources");
    const cards = player.querySelector(".host-action-cards");
    const awards = [];
    if (game?.awards?.road === index) awards.push("Nejdelší cesta");
    if (game?.awards?.army === index) awards.push("Největší vojsko");
    hand.hidden = !summary;
    player.querySelector("h3").hidden = !summary;
    if (summary) {
      hand.querySelector("strong").textContent = `${summary.resourceCount} · ${summary.points} b.`;
      const items = [...summary.playedCards, ...awards];
      if (summary.revealedPoints) items.push(`Bod × ${summary.revealedPoints}`);
      const currentCards = [...cards.children].map((item) => item.textContent);
      if (currentCards.join("|") !== items.join("|")) {
        cards.replaceChildren(...items.map((name) => {
          const item = document.createElement("li");
          item.textContent = name;
          return item;
        }));
      }
      cards.hidden = items.length === 0;
      player.querySelector(".host-no-cards").hidden = items.length > 0;
    } else {
      cards.hidden = true;
      player.querySelector(".host-no-cards").hidden = true;
    }
  });
  const mapSignature = JSON.stringify([state.board, game?.lots, game?.roads, game?.roll, players]);
  if (mapSignature !== hostMapSignature) {
    hostMapSignature = mapSignature;
    renderMap(byId("host-map"), state);
  }
}

function renderPlayer() {
  const name = state.players[state.slot] || "";
  const nameField = byId("player-name");
  byId("room-player-title").textContent = name || "Hráč";
  byId("room-lobby").hidden = Boolean(state.game);
  byId("player-name-form").hidden = state.stage !== "lobby";
  byId("room-player").hidden = !state.game;
  byId("player-turn").hidden = !state.game;
  byId("player-status").hidden = !state.game;
  if (document.activeElement !== nameField) nameField.value = name;
  details.textContent = state.stage === "preview" ? "Hostitel připravuje mapu." : name ? "Jméno je uložené. Počkej, až hostitel zahájí hru." : "";
  if (!state.game) {
    playerKey = undefined;
    playerUI.resetGame();
    return;
  }

  const nextKey = snapshotKey([state.slot, state.players, state.game]);
  if (nextKey !== playerKey) {
    playerKey = nextKey;
    playerUI.renderGame(state, change);
  }
}

function showNextFlash() {
  const flash = byId("roll-flash");
  const roll = pendingFlashes.shift();
  flash.hidden = true;
  if (!roll) return;
  const total = roll.dice[0] + roll.dice[1];
  renderDice(flash, [roll], []);
  flash.setAttribute("aria-label", `Padlo ${total}`);
  // Restart the animation even when the previous result is still showing.
  void flash.offsetWidth;
  flash.hidden = false;
  flashTimeout = window.setTimeout(() => {
    flashTimeout = undefined;
    showNextFlash();
  }, 2300);
}

function renderRollFlash() {
  const round = state.game?.round;
  const firstView = round !== flashRound;
  if (firstView) {
    clearTimeout(flashTimeout);
    flashTimeout = undefined;
    pendingFlashes.length = 0;
    byId("roll-flash").hidden = true;
    flashRound = round;
    lastSeenRoll = 0;
  }
  if (!state.game) return;

  for (const roll of state.game.recentRolls) {
    if (roll.turnNumber <= lastSeenRoll) continue;
    lastSeenRoll = roll.turnNumber;
    if (firstView && Math.abs((state.game.serverTime ?? Date.now()) - roll.at) > 6000) continue;
    pendingFlashes.push(roll);
  }
  if (flashTimeout === undefined && pendingFlashes.length) showNextFlash();
}

function pageForRole(role) {
  return role ? `${role}.html` : "index.html";
}

function render() {
  if (page === "choose") {
    if (state.role) {
      location.replace(pageForRole(state.role));
      return;
    }
    byId("room-choices").hidden = state.stage !== "lobby";
    byId("room-reset").hidden = !client.demo;
    details.textContent = state.stage !== "lobby"
      ? "Místa jsou uzamčená. Připojit se bude možné v předsálí."
      : client.demo ? "Ukázku můžeš vyzkoušet v několika kartách tohoto prohlížeče." : "";
    return;
  }

  if (state.role !== page) {
    location.replace(pageForRole(state.role));
    return;
  }
  leaveLink.hidden = state.stage !== "lobby";
  if (page === "host") renderHost();
  else renderPlayer();
  renderRollFlash();
}

async function change(action, feedback = errorMessage) {
  if (busy) return false;
  busy = true;
  updateVersion += 1;
  feedback.textContent = "";
  try {
    const round = state.game?.round;
    state = await client.act(round === undefined ? action : { round, ...action });
    return true;
  } catch (error) {
    feedback.textContent = error.message;
    return false;
  } finally {
    busy = false;
    render();
  }
}

async function refresh() {
  if (busy || refreshing) return;
  refreshing = true;
  const version = updateVersion;
  try {
    const snapshot = await client.get();
    if (busy || version !== updateVersion) return;
    const changed = snapshotKey(snapshot) !== snapshotKey(state);
    state = snapshot;
    if (connectionLost) {
      connectionLost = false;
      errorMessage.textContent = "";
    }
    if (changed) render();
  } catch {
    if (!busy && version === updateVersion) {
      connectionLost = true;
      errorMessage.textContent = "Spojení se přerušilo. Čekám na obnovení.";
    }
  } finally {
    refreshing = false;
  }
}

async function start() {
  try {
    if (page === "player") playerUI = await import("./player.js");
    client = await roomClient();
    state = await client.get();
    if (page !== "choose" && state.role !== page && state.stage === "lobby") {
      state = await client.act({ type: "role", role: page });
    }
  } catch (error) {
    errorMessage.textContent = error.message;
    if (leaveLink) leaveLink.hidden = false;
    return;
  }

  render();
  leaveLink?.addEventListener("click", async (event) => {
    event.preventDefault();
    await change({ type: "role", role: null });
  });
  for (const [id, action] of [
    ["room-start", { type: "start" }],
    ["regenerate-map", { type: "regenerate-map" }],
    ["approve-map", { type: "approve-map" }],
    ["room-evaluate", { type: "evaluate" }],
    ["room-dismiss-evaluation", { type: "dismiss-evaluation" }],
    ["tie-continue", { type: "resolve-tie", continue: true }],
    ["tie-finish", { type: "resolve-tie", continue: false }],
  ]) byId(id)?.addEventListener("click", () => change(action));
  byId("room-reset")?.addEventListener("click", async () => {
    if (!window.confirm("Chceš obnovit ukázku a odpojit její hráče?")) return;
    await client.reset();
    await refresh();
  });
  byId("room-end")?.addEventListener("click", () => {
    if (state.stage === "preview" || window.confirm("Chceš ukončit probíhající hru?")) {
      change({ type: "end" });
    }
  });
  byId("player-name-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    change({ type: "name", name: byId("player-name").value });
  });
  if (client.demo) {
    window.addEventListener("storage", (event) => {
      if (event.key === storageKey) refresh();
    });
  }
  window.setInterval(refresh, 1000);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refresh();
  });
}

start();
