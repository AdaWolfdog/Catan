import test from "node:test";
import assert from "node:assert/strict";
import { createRoom, applyRoomAction, roomView } from "./room.js";

function seeded() { let n = 123456789; return () => { n = (1664525 * n + 1013904223) >>> 0; return n / 4294967296; }; }
function setup(count = 3) {
  const room = createRoom(seeded());
  applyRoomAction(room, "h", { type: "role", role: "host" });
  for (let i = 0; i < count; i++) {
    applyRoomAction(room, `p${i}`, { type: "role", role: "player" });
    applyRoomAction(room, `p${i}`, { type: "name", name: `Player ${i}` });
  }
  return room;
}
const action = (room, id, type, extra = {}) => applyRoomAction(room, id, { type, ...extra });

test("lobby accepts three or four named players and requires names before preview", () => {
  const room = createRoom(seeded());
  action(room, "h", "role", { role: "host" });
  for (let i = 0; i < 3; i++) action(room, `p${i}`, "role", { role: "player" });
  assert.equal(roomView(room, "h").ready, false);
  assert.throws(() => action(room, "h", "start"), /pojmenované/i);
  for (let i = 0; i < 3; i++) action(room, `p${i}`, "name", { name: `P${i}` });
  assert.equal(roomView(room, "h").ready, true);
  action(room, "h", "start");
  assert.equal(roomView(room, "h").stage, "preview");
  const full = setup(4);
  action(full, "h", "start");
  assert.equal(roomView(full, "h").players.filter(Boolean).length, 4);
});

test("preview is host controlled, regenerable, approval starts round and locks seats", () => {
  const room = setup();
  assert.throws(() => action(room, "p0", "start"), /hostitel/i);
  action(room, "h", "start");
  assert.throws(() => action(room, "p0", "regenerate-map"), /hostitel/i);
  assert.throws(() => action(room, "p0", "approve-map"), /hostitel/i);
  action(room, "h", "regenerate-map");
  action(room, "h", "approve-map");
  assert.equal(roomView(room, "h").stage, "game");
  assert.equal(roomView(room, "h").active, true);
  assert.throws(() => action(room, "p0", "role", { role: null }), /uzamčen/i);
  assert.throws(() => action(room, "p0", "name", { name: "Changed" }), /předsálí/i);
});

test("seat and own-hand privacy, and stale lifecycle commands are rejected", () => {
  const room = setup(4);
  action(room, "h", "start"); action(room, "h", "approve-map");
  const view = roomView(room, "p0");
  assert.equal(view.role, "player");
  assert.equal(view.game.own !== null, true);
  assert.equal(roomView(room, "h").game.own, null);
  assert.equal("hand" in roomView(room, "h").game.players[0], false);
  action(room, "h", "end");
  assert.equal(roomView(room, "h").stage, "lobby");
  assert.throws(() => action(room, "h", "approve-map"), /náhledu/i);
  assert.throws(() => action(room, "h", "end"), /Probíhající/i);
  assert.throws(() => action(room, "p0", "role", { role: "host" }), /hostitel už|uzamčen/i);
});
