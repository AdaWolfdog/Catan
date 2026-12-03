import { generateBoard, terrainResources } from "./board.js";
import { applyRoomAction, createRoom, roomView } from "./room.js";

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
let boardSignature;
let playerKey;

function browserClient() {
  const id = sessionStorage.getItem(deviceKey) ?? crypto.randomUUID();
  sessionStorage.setItem(deviceKey, id);
  const withRoomLock = (operation) => (
    navigator.locks ? navigator.locks.request(storageKey, operation) : operation()
  );
  const readRoom = () => {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return createRoom();

    const room = JSON.parse(saved);
    if (room.board.tiles.includes("Jezero") || room.board.ports.some((port) => !port.ratio)) {
      room.board = generateBoard();
      localStorage.setItem(storageKey, JSON.stringify(room));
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
  if (probe.status === 404) return browserClient();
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

const edgePositions = [[83, 1], [126, 50], [83, 99], [17, 99], [-26, 50], [17, 1]];

function renderBoard(board) {
  const signature = JSON.stringify(board);
  if (signature === boardSignature) return;
  boardSignature = signature;

  const hexes = [...document.querySelectorAll(".board .hex")];
  const cells = hexes.map((hex, index) => {
    let cell = hex.parentElement;
    if (!cell.classList.contains("hex-cell")) {
      cell = document.createElement("span");
      cell.className = "hex-cell";
      hex.before(cell);
      cell.append(hex);
    }
    const terrain = board.tiles[index];
    const resource = terrainResources[terrain];
    hex.textContent = terrain;
    if (resource) {
      const label = document.createElement("span");
      label.className = "tile-resource";
      label.textContent = resource;
      hex.append(label);
    }
    hex.title = resource ? `${terrain} – ${resource}` : terrain;
    cell.querySelectorAll(".map-port").forEach((port) => port.remove());
    return cell;
  });

  board.ports.forEach(({ tile, edge, resource, ratio }) => {
    const port = document.createElement("span");
    port.className = "map-port";
    port.dataset.edge = edge;
    const name = document.createElement("span");
    name.textContent = resource ?? "Obecné";
    const rate = document.createElement("strong");
    rate.textContent = ratio;
    port.append(name, rate);
    port.title = `Výměnné místo ${name.textContent} ${ratio}`;
    port.setAttribute("role", "img");
    port.setAttribute("aria-label", port.title);
    const [x, y] = edgePositions[edge];
    port.style.left = `${x}%`;
    port.style.top = `${y}%`;
    cells[tile].append(port);
  });
}

function renderHost() {
  byId("room-host").hidden = false;
  byId("room-start").hidden = state.active;
  byId("room-start").disabled = busy || !state.ready;
  byId("room-end").hidden = !state.active;
  byId("room-end").disabled = busy;
  byId("open-player-tab").hidden = state.active || !client.demo;
  byId("room-turn").hidden = !state.active;
  byId("active-player").textContent = state.players[0] ?? "";

  const named = state.players.filter(Boolean).length;
  details.textContent = state.active
    ? "Hra probíhá."
    : `Jméno zadali ${named} ze 4 hráčů.`;

  document.querySelectorAll(".host-player").forEach((player, index) => {
    const name = state.players[index];
    player.querySelector("h2").textContent = name || `Hráč ${index + 1}`;
    player.querySelectorAll("h3, .host-player-resources, .host-action-cards, .host-no-cards")
      .forEach((element) => { element.hidden = !state.active; });
  });
  renderBoard(state.board);
}

function renderPlayer() {
  const name = state.players[state.slot] || "";
  const nameField = byId("player-name");
  byId("room-player-title").textContent = name || "Hráč";
  byId("room-lobby").hidden = state.active;
  byId("room-player").hidden = !state.active;
  byId("player-status").hidden = !state.active;
  if (document.activeElement !== nameField) nameField.value = name;
  details.textContent = name ? "Jméno je uložené. Počkej, až hostitel zahájí hru." : "";
  if (!state.active) {
    playerKey = undefined;
    if (byId("action-dialog").open) byId("action-dialog").close();
    return;
  }

  const nextKey = JSON.stringify([state.slot, state.players, state.board]);
  if (nextKey !== playerKey) {
    playerKey = nextKey;
    document.dispatchEvent(new CustomEvent("room-player", { detail: state }));
  }
}

function pageForRole(role) {
  return role ? `${role}.html` : "index.html";
}

function render() {
  if (page === "choose") {
    if (state.active && state.role) {
      location.replace(pageForRole(state.role));
      return;
    }
    byId("room-choices").hidden = state.active;
    byId("room-reset").hidden = !client.demo;
    details.textContent = state.active
      ? "Hra už probíhá. Připojit se bude možné po jejím ukončení."
      : client.demo ? "Ukázku můžeš vyzkoušet v několika kartách tohoto prohlížeče." : "";
    return;
  }

  if (state.role !== page) {
    location.replace(pageForRole(state.role));
    return;
  }
  leaveLink.hidden = state.active;
  if (page === "host") renderHost();
  else renderPlayer();
}

async function change(action) {
  if (busy) return false;
  busy = true;
  updateVersion += 1;
  errorMessage.textContent = "";
  try {
    state = await client.act(action);
    return true;
  } catch (error) {
    errorMessage.textContent = error.message;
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
    state = snapshot;
    render();
  } catch {
    if (!busy && version === updateVersion) {
      errorMessage.textContent = "Spojení s herním serverem se přerušilo.";
    }
  } finally {
    refreshing = false;
  }
}

async function start() {
  try {
    client = await roomClient();
    state = await client.get();
    if (page !== "choose" && state.role !== page && !state.active) {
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
  byId("room-start")?.addEventListener("click", () => change({ type: "start" }));
  byId("room-reset")?.addEventListener("click", async () => {
    if (!window.confirm("Chceš obnovit ukázku a odpojit její hráče?")) return;
    await client.reset();
    await refresh();
  });
  byId("room-end")?.addEventListener("click", () => {
    if (window.confirm("Chceš ukončit probíhající hru?")) change({ type: "end" });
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
