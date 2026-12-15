import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createWebGame } from "./worker.js";

const origin = "https://game.example";
const migration = readFileSync(new URL("../drizzle/0000_shared_room.sql", import.meta.url), "utf8");
const ticketMigration = readFileSync(new URL("../drizzle/0001_host_access_ticket.sql", import.meta.url), "utf8");

function testEnv(t) {
  const database = new DatabaseSync(":memory:");
  database.exec(migration);
  database.exec(ticketMigration);
  t.after(() => database.close());
  return {
    HOST_KEY: "test-host-key",
    PLAYER_KEY: "test-player-key",
    SESSION_SECRET: "test-signing-key",
    DB: {
      prepare(statement) {
        return {
          bind(...values) {
            return {
              async first() { return database.prepare(statement).get(...values); },
              async run() { return { meta: database.prepare(statement).run(...values) }; },
            };
          },
        };
      },
    },
  };
}

function request(worker, env, path, { cookie, body, requestOrigin = origin } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body) {
    headers.Origin = requestOrigin;
    headers["Content-Type"] = "application/json";
  }
  return worker.fetch(new Request(origin + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body && JSON.stringify(body),
  }), env);
}

async function invite(worker, env, role) {
  const response = await request(worker, env, "/api/access", {
    body: { role, key: role === "host" ? env.HOST_KEY : env.PLAYER_KEY },
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; SameSite=Lax; Secure/);
  return cookie.split(";")[0];
}

function makeHostTicket(secret, secondsToExpiry = 60) {
  const expires = Math.floor(Date.now() / 1000) + secondsToExpiry;
  const nonce = randomBytes(16).toString("hex");
  const proof = createHmac("sha256", secret).update(`host-ticket.v1.${expires}.${nonce}`).digest("hex");
  return `v1.${expires}.${nonce}.${proof}`;
}

test("the browser can redeem a valid URL ticket once and continue with its host cookie", async (t) => {
  const env = testEnv(t);
  const worker = createWebGame(new Map());
  const ticket = makeHostTicket(env.HOST_KEY);
  const body = { role: "host", ticket };
  const redeem = async (value, cookie) => request(worker, env, "/api/access", { body: value, cookie });

  assert.equal((await redeem({ role: "player", ticket })).status, 403);
  assert.equal((await redeem({ role: "host", ticket: makeHostTicket(env.HOST_KEY, -1) })).status, 403);
  assert.equal((await redeem({ role: "host", ticket: makeHostTicket("wrong-key") })).status, 403);

  const results = await Promise.all([redeem(body), redeem(body)]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  const cookie = results.find(response => response.ok).headers.get("set-cookie").split(";")[0];
  assert.equal((await redeem(body, cookie)).status, 200);
  const snapshot = await (await request(worker, env, "/api/room", { cookie })).json();
  assert.equal(snapshot.accessRole, "host");
  assert.equal((await redeem({ role: "host", key: env.HOST_KEY })).status, 200);
});

test("online requests require the correct invitation on the game origin", async (t) => {
  const env = testEnv(t);
  const game = createWebGame(new Map());
  const anonymous = await request(game, env, "/api/room");
  assert.equal(anonymous.status, 403);
  assert.equal((await anonymous.json()).code, "ROOM_INVITE_REQUIRED");

  const wrongRole = await request(game, env, "/api/access", { body: { role: "host", key: env.PLAYER_KEY } });
  assert.equal(wrongRole.status, 403);
  const offSite = await request(game, env, "/api/access", {
    requestOrigin: "https://another.example",
    body: { role: "host", key: env.HOST_KEY },
  });
  assert.equal(offSite.status, 403);

  const player = await invite(game, env, "player");
  const denied = await request(game, env, "/api/room", { cookie: player, body: { type: "role", role: "host" } });
  assert.equal(denied.status, 409);
  const forged = await request(game, env, "/api/room", { cookie: player.replace("player.", "host.") });
  assert.equal(forged.status, 403);
});

test("concurrent participants share one persisted game after the worker changes", async (t) => {
  const env = testEnv(t);
  const firstWorker = createWebGame(new Map());
  const secondWorker = createWebGame(new Map());
  const host = await invite(firstWorker, env, "host");
  const players = await Promise.all(Array.from({ length: 4 }, () => invite(secondWorker, env, "player")));

  const roles = await Promise.all([
    request(firstWorker, env, "/api/room", { cookie: host, body: { type: "role", role: "host" } }),
    ...players.map(cookie => request(secondWorker, env, "/api/room", { cookie, body: { type: "role", role: "player" } })),
  ]);
  assert.ok(roles.every(response => response.status === 200));
  const names = await Promise.all(players.map((cookie, index) => request(firstWorker, env, "/api/room", {
    cookie, body: { type: "name", name: `Hráč webu ${index + 1}` },
  })));
  assert.ok(names.every(response => response.status === 200));

  const hostView = await (await request(secondWorker, env, "/api/room", { cookie: host })).json();
  assert.equal(hostView.ready, true);
  assert.equal(new Set(hostView.players).size, 4);
  assert.equal(hostView.invitation, "/#join=" + env.PLAYER_KEY);

  for (const type of ["start", "approve-map"]) {
    assert.equal((await request(secondWorker, env, "/api/room", { cookie: host, body: { type } })).status, 200);
  }

  const shared = await Promise.all(players.map(async (cookie) =>
    (await request(firstWorker, env, "/api/room", { cookie })).json()
  ));
  assert.equal(new Set(shared.map(view => view.slot)).size, 4);
  assert.ok(shared.every(view => view.game.round === 1 && view.game.phase === "initiative"));
  assert.ok(shared.every(view => !Object.hasOwn(view, "invitation")));
  assert.ok(shared.every(view => view.board.numbers.join() === shared[0].board.numbers.join()));
});
