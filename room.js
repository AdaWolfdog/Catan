import { generateBoard } from "./board.js";
import { applyGameAction, createGame, gameView } from "./game.js";

const playerLimit = 4;
const nameLimit = 24;

export function createRoom(random = Math.random) {
  return {
    stage: "lobby",
    host: null,
    players: Array(playerLimit).fill(null),
    board: generateBoard(random),
    round: 0,
    game: null,
    random,
  };
}

function playerSlot(room, id) {
  return room.players.findIndex(player => player?.device === id);
}

function playersReady(room) {
  const joined = room.players.filter(Boolean);
  return joined.length >= 3 && joined.every(player => Boolean(player.name));
}

export function roomView(room, id) {
  const slot = playerSlot(room, id);
  const host = room.host === id;
  return {
    active: room.stage === "game",
    stage: room.stage,
    role: host ? "host" : slot >= 0 ? "player" : null,
    slot,
    players: room.players.map(player => player?.name ?? null),
    ready: playersReady(room),
    board: room.board,
    game: room.game ? gameView(room.game, slot, Date.now(), host) : null,
  };
}

function setRole(room, id, role) {
  if (!["host", "player", null].includes(role)) throw new Error("Vyber platnou roli.");

  const slot = playerSlot(room, id);
  const current = room.host === id ? "host" : slot >= 0 ? "player" : null;
  if (current === role) return;
  if (room.stage !== "lobby") throw new Error("Místa jsou uzamčená.");

  const vacant = room.players.indexOf(null);
  if (role === "host" && room.host) throw new Error("Hostitel už je připojený.");
  if (role === "player" && vacant < 0) throw new Error("Všechna čtyři hráčská místa jsou obsazená.");

  if (current === "host") room.host = null;
  if (slot >= 0) room.players[slot] = null;
  if (role === "host") room.host = id;
  if (role === "player") room.players[vacant] = { device: id, name: "" };
}

function setName(room, id, proposed) {
  const slot = playerSlot(room, id);
  if (slot < 0 || room.stage !== "lobby") throw new Error("Jméno lze nastavit jen v předsálí.");

  const name = typeof proposed === "string" ? proposed.trim().normalize("NFC") : "";
  if (!name || name.length > nameLimit || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new Error(`Zadej jméno dlouhé 1 až ${nameLimit} znaků.`);
  }
  const normalized = name.toLocaleLowerCase("cs");
  if (room.players.some((player, index) => index !== slot && player?.name.toLocaleLowerCase("cs") === normalized)) {
    throw new Error("Tohle jméno už používá jiný hráč.");
  }
  room.players[slot].name = name;
}

export function applyRoomAction(room, id, action) {
  const host = room.host === id;
  const random = room.random ?? Math.random;
  switch (action?.type) {
    case "role":
      setRole(room, id, action.role);
      break;
    case "name":
      setName(room, id, action.name);
      break;
    case "start":
      if (!host || room.stage !== "lobby") throw new Error("Náhled může spustit jen hostitel v předsálí.");
      if (!playersReady(room)) throw new Error("Potřebujete alespoň tři pojmenované hráče.");
      room.board = generateBoard(random);
      room.stage = "preview";
      break;
    case "regenerate-map":
      if (!host || room.stage !== "preview") throw new Error("Mapu může změnit jen hostitel v náhledu.");
      room.board = generateBoard(random);
      break;
    case "approve-map": {
      if (!host || room.stage !== "preview") throw new Error("Mapu může schválit jen hostitel v náhledu.");
      const slots = room.players.flatMap((player, slot) => player ? [slot] : []);
      room.game = createGame(room.round + 1, room.board, slots, random);
      room.round++;
      room.stage = "game";
      break;
    }
    case "end":
      if (!host || room.stage === "lobby") throw new Error("Probíhající hru nebo náhled může ukončit jen hostitel.");
      room.board = generateBoard(random);
      room.game = null;
      room.stage = "lobby";
      break;
    default:
      if (!room.game) throw new Error("Hra ještě neprobíhá.");
      applyGameAction(room.game, playerSlot(room, id), action, random, Date.now(), host);
  }
  return roomView(room, id);
}
