import { generateBoard } from "./board.js";
import { applyGameAction, createGame, gameView } from "./game.js";

const playerLimit = 4;
const nameLimit = 24;

export function createRoom() {
  return {
    active: false,
    host: null,
    players: Array(playerLimit).fill(null),
    board: generateBoard(),
    round: 0,
    game: null,
  };
}

export function startRound(room) {
  room.round = (room.round ?? 0) + 1;
  room.game = createGame(room.round);
  room.active = true;
}

function playerSlot(room, id) {
  return room.players.findIndex((player) => player?.device === id);
}

export function roomView(room, id) {
  const slot = playerSlot(room, id);
  const players = room.players.map((player) => player?.name ?? null);
  return {
    active: room.active,
    role: room.host === id ? "host" : slot >= 0 ? "player" : null,
    slot,
    players,
    ready: players.every(Boolean),
    board: room.board,
    game: room.active && room.game ? gameView(room.game, slot) : null,
  };
}

function setRole(room, id, role) {
  if (role !== "host" && role !== "player" && role !== null) {
    throw new Error("Vyber platnou roli.");
  }

  const slot = playerSlot(room, id);
  const currentRole = room.host === id ? "host" : slot >= 0 ? "player" : null;
  if (currentRole === role) return;
  if (room.active) throw new Error("Hra probíhá a role jsou uzamčené.");

  if (role === "host" && room.host) throw new Error("Hostitel už je připojený.");
  const vacantSlot = room.players.indexOf(null);
  if (role === "player" && vacantSlot < 0) throw new Error("Všechna čtyři hráčská místa jsou obsazená.");

  if (currentRole === "host") room.host = null;
  if (slot >= 0) room.players[slot] = null;

  if (role === "host") room.host = id;
  if (role === "player") room.players[vacantSlot] = { device: id, name: "" };
}

function setName(room, id, proposedName) {
  const slot = playerSlot(room, id);
  if (slot < 0 || room.active) throw new Error("Jméno si může hráč nastavit před zahájením hry.");

  const name = typeof proposedName === "string" ? proposedName.trim().normalize("NFC") : "";
  if (!name || name.length > nameLimit || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new Error(`Zadej jméno dlouhé 1 až ${nameLimit} znaků.`);
  }
  const normalized = name.toLocaleLowerCase("cs");
  if (room.players.some((player, index) => (
    index !== slot && player?.name.toLocaleLowerCase("cs") === normalized
  ))) {
    throw new Error("Tohle jméno už používá jiný hráč.");
  }
  room.players[slot].name = name;
}

export function applyRoomAction(room, id, action) {
  switch (action?.type) {
    case "role":
      setRole(room, id, action.role);
      break;
    case "name":
      setName(room, id, action.name);
      break;
    case "start":
      if (room.host !== id) throw new Error("Hru může zahájit jen hostitel.");
      if (room.active) throw new Error("Hra už probíhá.");
      if (!room.players.every((player) => player?.name)) {
        throw new Error("Hru lze zahájit, až všichni čtyři hráči zadají jméno.");
      }
      startRound(room);
      break;
    case "end":
      if (room.host !== id || !room.active) throw new Error("Probíhající hru může ukončit jen hostitel.");
      room.board = generateBoard();
      room.active = false;
      room.game = null;
      break;
    default:
      if (!room.active || !room.game) throw new Error("Hra ještě neprobíhá.");
      applyGameAction(room.game, playerSlot(room, id), action);
  }
  return roomView(room, id);
}
