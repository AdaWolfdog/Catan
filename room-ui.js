import { gameRolls, playerColors, renderDice, renderMap } from "./map-view.js";

const page = document.body.dataset.roomPage;
const byId = (id) => document.getElementById(id);
const details = byId("room-details");
const errorMessage = byId("room-error");
const leaveLink = document.querySelector("[data-leave]");
const retryButton = byId("room-retry");
const roomUrl = new URL("api/room", location.href);

class RoomConnectionError extends Error {}
class RoomInviteError extends Error {}

let state;
let hosted = false;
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

async function requestRoom(action) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  let response;
  let snapshot;
  try {
    response = await fetch(roomUrl, {
      cache: "no-store",
      signal: controller.signal,
      ...(action ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      } : {}),
    });
    const mediaType = response.headers.get("content-type")?.split(";")[0].trim();
    if (mediaType !== "application/json") throw new RoomConnectionError();
    snapshot = await response.json();
  } catch {
    throw new RoomConnectionError();
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    if (response.status === 403 && snapshot?.code === "ROOM_INVITE_REQUIRED") {
      throw new RoomInviteError();
    }
    if (action && response.status === 409 && typeof snapshot?.error === "string") {
      throw new Error(snapshot.error);
    }
    throw new RoomConnectionError();
  }
  if (!["lobby", "preview", "game"].includes(snapshot?.stage) ||
      ![null, "host", "player"].includes(snapshot.role) ||
      !Array.isArray(snapshot.players) || !snapshot.board ||
      (snapshot.stage === "game" && !snapshot.game)) {
    throw new RoomConnectionError();
  }
  hosted ||= snapshot.accessRole === "host" || snapshot.accessRole === "player";
  return snapshot;
}

function hideRoom() {
  if (page === "choose") {
    byId("entry-title").textContent = "Herní stůl";
    details.textContent = "";
    byId("room-choices").hidden = true;
  } else if (page === "host") {
    byId("room-host").hidden = true;
  } else {
    document.querySelector("dialog[open]")?.close();
    byId("room-lobby").hidden = true;
    byId("room-player").hidden = true;
    byId("trade-inbox").hidden = true;
    byId("player-turn").hidden = true;
    byId("player-status").hidden = true;
  }
}

function showInviteRequired(message = "") {
  hosted = true;
  state = undefined;
  hideRoom();
  byId("invite-required").hidden = false;
  byId("lan-instructions")?.setAttribute("hidden", "");
  if (leaveLink) leaveLink.hidden = true;
  errorMessage.textContent = message;
  retryButton.hidden = true;
}

function showConnectionError() {
  connectionLost = true;
  errorMessage.textContent = hosted
    ? "K hernímu serveru se teď nelze připojit. Zkus to znovu za chvíli."
    : "Herní server není dostupný. Ověř připojení k Wi-Fi a použij stejnou síťovou adresu z terminálu jako hostitel.";
  retryButton.hidden = false;
  hideRoom();
  if (page === "choose") byId("lan-instructions").hidden = hosted;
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
  const invitation = state.invitation?.startsWith("/#join=")
    ? new URL(state.invitation, location.origin).href : "";
  byId("room-invitation").hidden = !invitation;
  const linkField = byId("invitation-link");
  if (linkField.value !== invitation) {
    linkField.value = invitation;
    byId("invitation-code").value = invitation ? new URL(invitation).hash.slice(1) : "";
    byId("invitation-status").textContent = "";
  }
  toggle("room-start", stage === "lobby", state.ready);
  toggle("regenerate-map", stage === "preview");
  toggle("approve-map", stage === "preview");
  toggle("room-end", stage !== "lobby");
  byId("room-end").textContent = stage === "preview" ? "Zrušit náhled mapy" : "Ukončit hru";
  toggle("room-evaluate", Boolean(ev?.available));
  toggle("room-dismiss-evaluation", Boolean(ev?.available));
  byId("tie-controls").hidden = !tie;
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
  details.textContent = state.stage === "preview"
    ? "Hostitel připravuje mapu. Po schválení se objeví kostky."
    : name ? "Jméno je uložené. Počkej, až hostitel zahájí hru." : "";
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
  byId("invite-required").hidden = true;
  if (page === "choose") {
    if (state.role) {
      location.replace(pageForRole(state.role));
      return;
    }
    byId("entry-title").textContent = "Vyber režim";
    byId("lan-instructions").hidden = true;
    byId("room-choices").hidden = state.stage !== "lobby";
    for (const link of document.querySelectorAll("[data-access-role]")) {
      link.hidden = Boolean(state.accessRole && state.accessRole !== link.dataset.accessRole);
    }
    details.textContent = state.stage !== "lobby"
      ? "Místa jsou uzamčená. Připojit se bude možné v předsálí."
      : state.accessRole === "host" ? "Otevři hrací plochu a zkopíruj pozvánku pro hráče."
      : state.accessRole === "player" ? "Otevři kartu hráče a zadej své jméno."
      : "Na jednom zařízení vyber Hostovat. Ostatní hráči otevřou stejnou adresu a vyberou Hrát.";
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
  if (!state || connectionLost || busy) return false;
  busy = true;
  updateVersion += 1;
  feedback.textContent = "";
  try {
    const round = state.game?.round;
    state = await requestRoom(round === undefined ? action : { round, ...action });
    return true;
  } catch (error) {
    if (error instanceof RoomInviteError) showInviteRequired();
    else if (error instanceof RoomConnectionError) showConnectionError();
    else feedback.textContent = error.message;
    return false;
  } finally {
    busy = false;
    if (state && !connectionLost) render();
  }
}

async function refresh(join = false) {
  if (busy || refreshing || (!state && !join)) return;
  refreshing = true;
  retryButton.disabled = true;
  const version = updateVersion;
  try {
    let snapshot = await requestRoom();
    if (join && page === "player") playerUI ??= await import("./player.js");
    if (join && page !== "choose" && snapshot.role !== page && snapshot.stage === "lobby" &&
        (!snapshot.accessRole || snapshot.accessRole === page)) {
      snapshot = await requestRoom({ type: "role", role: page });
    }
    if (busy || version !== updateVersion) return;
    const changed = !state || snapshotKey(snapshot) !== snapshotKey(state);
    state = snapshot;
    if (join || connectionLost) {
      connectionLost = false;
      retryButton.hidden = true;
      errorMessage.textContent = "";
      playerKey = undefined;
      render();
    } else if (changed) {
      render();
    }
  } catch (error) {
    if (busy || version !== updateVersion) return;
    if (error instanceof RoomInviteError) showInviteRequired();
    else if (error instanceof RoomConnectionError) showConnectionError();
    else {
      errorMessage.textContent = error.message;
      if (leaveLink) leaveLink.hidden = false;
    }
  } finally {
    refreshing = false;
    retryButton.disabled = false;
  }
}

function codeAccess(code) {
  const match = /^(host|join)=(.*)$/.exec(code);
  if (!match) return null;
  const [, route, token] = match;
  const role = route === "host" ? "host" : "player";
  try {
    return { role, key: decodeURIComponent(token) };
  } catch {
    return { role, key: "" };
  }
}

function urlAccess(url) {
  if (url.searchParams.has("host_ticket")) {
    return { role: "host", ticket: url.searchParams.get("host_ticket") };
  }
  return codeAccess(url.hash.slice(1));
}

function manualAccess(value) {
  const text = value.trim();
  const code = codeAccess(text.replace(/^#/, ""));
  if (code) return code;
  try {
    const url = new URL(text);
    return url.origin === location.origin && !url.username && !url.password ? urlAccess(url) : null;
  } catch {
    return null;
  }
}

async function exchangeInvite(credentials) {
  const submit = byId("submit-invite");
  showInviteRequired();
  if (submit) submit.disabled = true;
  details.textContent = "Ověřuji pozvánku…";
  try {
    if (!credentials?.key && !credentials?.ticket) {
      showInviteRequired("Zadej úplný kód nebo odkaz z pozvánky.");
      return;
    }
    const response = await fetch(new URL("/api/access", roomUrl), {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
      signal: AbortSignal.timeout?.(5000),
    });
    if (response.status === 403 || response.status === 409) {
      showInviteRequired(response.status === 409
        ? "Pozvánku už nelze použít. Zadej nový odkaz nebo kód."
        : "Pozvánka je neplatná nebo vypršela. Zkontroluj kód, případně požádej o nový.");
      return;
    }
    if (!response.ok) throw new RoomConnectionError();
    const access = await response.json();
    if (access.role !== credentials.role) throw new RoomConnectionError();
    location.replace(pageForRole(access.role));
  } catch {
    showInviteRequired("Ověření se nepodařilo dokončit. Zadej odkaz nebo kód znovu.");
  } finally {
    details.textContent = "";
    if (submit) submit.disabled = false;
  }
}

async function start() {
  if (location.hostname.endsWith(".github.io")) {
    if (page !== "choose") {
      location.replace(pageForRole(null));
    } else {
      byId("online-instructions").hidden = false;
      byId("lan-instructions").hidden = true;
    }
    return;
  }

  byId("invite-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (byId("submit-invite").disabled) return;
    const input = byId("invite-value");
    const credentials = manualAccess(input.value);
    input.value = "";
    exchangeInvite(credentials);
  });

  const entryUrl = new URL(location.href);
  const credentials = urlAccess(entryUrl);
  if (credentials) {
    entryUrl.searchParams.delete("host_ticket");
    if (codeAccess(entryUrl.hash.slice(1))) entryUrl.hash = "";
    history.replaceState(history.state, "", entryUrl.pathname + entryUrl.search + entryUrl.hash);
    await exchangeInvite(credentials);
    return;
  }

  for (const [button, field] of [
    ["copy-invitation", "invitation-link"],
    ["copy-invitation-code", "invitation-code"],
  ]) byId(button)?.addEventListener("click", async () => {
    const input = byId(field);
    const status = byId("invitation-status");
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = field === "invitation-code" ? "Kód byl zkopírován." : "Odkaz byl zkopírován.";
    } catch {
      input.focus();
      input.select();
      status.textContent = "Text je vybraný. Zkopíruj jej klávesovou zkratkou nebo v nabídce pro kopírování.";
    }
  });
  retryButton.addEventListener("click", () => refresh(!state));
  leaveLink?.addEventListener("click", (event) => {
    if (state?.role !== page || connectionLost) return;
    event.preventDefault();
    change({ type: "role", role: null });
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
  byId("room-end")?.addEventListener("click", () => {
    if (state.stage === "preview" || window.confirm("Chceš ukončit probíhající hru?")) {
      change({ type: "end" });
    }
  });
  byId("player-name-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    change({ type: "name", name: byId("player-name").value });
  });
  refresh(true);
  window.setInterval(() => refresh(), 1000);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refresh();
  });
}

start();
