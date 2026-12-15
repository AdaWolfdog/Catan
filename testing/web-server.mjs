import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { loadAssets } from "../web/assets.mjs";
import { createWebGame } from "../web/worker.js";

const database = new DatabaseSync(process.env.TEST_DB_PATH ?? ":memory:");
const migration = readFileSync(new URL("../drizzle/0000_shared_room.sql", import.meta.url), "utf8");
if (!database.prepare("SELECT name FROM sqlite_master WHERE name = 'shared_room'").get()) database.exec(migration);
if (!database.prepare("SELECT name FROM sqlite_master WHERE name = 'host_access_ticket'").get()) {
  database.exec(readFileSync(new URL("../drizzle/0001_host_access_ticket.sql", import.meta.url), "utf8"));
}

const DB = {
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
};
const env = { DB, HOST_KEY: process.env.HOST_KEY, PLAYER_KEY: process.env.PLAYER_KEY, SESSION_SECRET: process.env.SESSION_SECRET };
const worker = createWebGame(await loadAssets(), { secureCookies: false });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const request = new Request(url, {
    method: req.method,
    headers: req.headers,
    ...(req.method === "GET" || req.method === "HEAD" ? {} : { body: req, duplex: "half" }),
  });
  const result = await worker.fetch(request, env);
  res.writeHead(result.status, Object.fromEntries(result.headers));
  res.end(Buffer.from(await result.arrayBuffer()));
});

server.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => {
  console.log(`Web game ready at http://localhost:${server.address().port}/`);
});
