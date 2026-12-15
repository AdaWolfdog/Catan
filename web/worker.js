import { applyRoomAction, createRoom, roomView } from "../room.js";

const maxBodyBytes = 16 * 1024;
const cookieName = "tabletop_web_device";
const maxMutationAttempts = 8;
const hostTicketLifetime = 7 * 24 * 60 * 60;
const encoder = new TextEncoder();
const roomRecord = "shared-game";

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(body, status = 200, extraHeaders) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function inviteRequired() {
  return new RequestError(403, "Otevři pozvánku od hostitele.", "ROOM_INVITE_REQUIRED");
}

function requireConfig(env) {
  if (!env.DB || !env.HOST_KEY || !env.PLAYER_KEY || !env.SESSION_SECRET) {
    throw new Error("Missing shared game runtime bindings.");
  }
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function decodeHex(value) {
  return Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
}

async function signingKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(secret, value) {
  return crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(value));
}

async function sessionFor(request, env) {
  const part = (request.headers.get("cookie") ?? "").split(/;\s*/).find(value => value.startsWith(`${cookieName}=`));
  const value = part?.slice(cookieName.length + 1);
  const match = /^(host|player)\.([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(value ?? "");
  if (!match) return null;
  const [, role, id, proof] = match;
  const valid = await crypto.subtle.verify("HMAC", await signingKey(env.SESSION_SECRET),
    decodeHex(proof), encoder.encode(`${role}.${id}`));
  return valid ? { role, id } : null;
}

async function validateHostTicket(ticket, env) {
  const match = /^v1\.([0-9]{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(ticket);
  if (!match) throw inviteRequired();
  const [, expires, nonce, proof] = match;
  const now = Math.floor(Date.now() / 1000);
  const until = Number(expires);
  if (until <= now || until > now + hostTicketLifetime) throw inviteRequired();
  const valid = await crypto.subtle.verify("HMAC", await signingKey(env.HOST_KEY), decodeHex(proof),
    encoder.encode(`host-ticket.v1.${expires}.${nonce}`));
  if (!valid) throw inviteRequired();
  return { nonce, until };
}

async function consumeHostTicket(env, { nonce, until }) {
  const result = await env.DB.prepare("INSERT OR IGNORE INTO host_access_ticket (nonce, expires_at) VALUES (?, ?)")
    .bind(nonce, until).run();
  if (result.meta.changes !== 1) {
    throw new RequestError(409, "Tento hostitelský odkaz už byl použit. Zadej hostitelský kód.");
  }
}

function requireSameOrigin(request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    throw new RequestError(403, "Použij adresu, na které je otevřená hra.");
  }
}

async function readAction(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new RequestError(415, "Herní akce vyžaduje JSON.");
  }

  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, "Chybí obsah herní akce.");
  const decoder = new TextDecoder();
  let length = 0;
  let source = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel();
        throw new RequestError(413, "Herní akce je příliš dlouhá.");
      }
      source += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  let action;
  try {
    action = JSON.parse(source + decoder.decode());
  } catch {
    throw new RequestError(400, "Herní akce musí být platný JSON.");
  }
  if (!action || typeof action !== "object" || Array.isArray(action)) {
    throw new RequestError(400, "Herní akce musí být objekt.");
  }
  return action;
}

async function grantAccess(request, env, secureCookies) {
  requireSameOrigin(request);
  const { key, role, ticket } = await readAction(request);
  if (!["host", "player"].includes(role)) throw inviteRequired();
  let hostTicket;
  if (typeof ticket === "string" && role === "host") {
    hostTicket = await validateHostTicket(ticket, env);
  } else {
    if (typeof key !== "string" || key.length > 128) throw inviteRequired();
    const expected = role === "host" ? env.HOST_KEY : env.PLAYER_KEY;
    const signedInput = await sign(env.SESSION_SECRET, key);
    const verified = await crypto.subtle.verify("HMAC", await signingKey(env.SESSION_SECRET), signedInput, encoder.encode(expected));
    if (!verified) throw inviteRequired();
  }

  const existing = await sessionFor(request, env);
  if (existing && existing.role !== role) {
    throw new RequestError(409, "Tento prohlížeč už má jinou roli. Pro druhou roli použij jiné zařízení nebo anonymní okno.");
  }
  if (hostTicket && !existing) await consumeHostTicket(env, hostTicket);
  // The host credential owns one seat even if the host resumes in a new browser.
  const id = role === "host" ? "00000000-0000-4000-8000-000000000001" : existing?.id ?? crypto.randomUUID();
  const value = `${role}.${id}`;
  const proof = hex(await sign(env.SESSION_SECRET, value));
  const secure = secureCookies ? "; Secure" : "";
  return json({ role }, 200, {
    "Set-Cookie": `${cookieName}=${value}.${proof}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax${secure}`,
  });
}

async function loadRoom(db) {
  const select = db.prepare("SELECT version, snapshot FROM shared_room WHERE id = ?").bind(roomRecord);
  const existing = await select.first();
  if (existing) return existing;
  await db.prepare("INSERT OR IGNORE INTO shared_room (id, version, snapshot) VALUES (?, 0, ?)")
    .bind(roomRecord, JSON.stringify(createRoom())).run();
  const initialized = await select.first();
  if (!initialized) throw new Error("Unable to initialize the shared room.");
  return initialized;
}

function snapshotFor(room, session, env) {
  const snapshot = roomView(room, session.id);
  return {
    ...snapshot,
    accessRole: session.role,
    ...(snapshot.role === "host" ? { invitation: `/#join=${encodeURIComponent(env.PLAYER_KEY)}` } : {}),
  };
}

async function sharedRoom(request, env) {
  const session = await sessionFor(request, env);
  if (!session) throw inviteRequired();

  const db = env.DB.withSession?.("first-primary") ?? env.DB;
  if (request.method === "GET") {
    const { snapshot } = await loadRoom(db);
    return json(snapshotFor(JSON.parse(snapshot), session, env));
  }
  requireSameOrigin(request);
  const action = await readAction(request);
  if (action.type === "role" && action.role !== null && action.role !== session.role) {
    throw new RequestError(409, "Tato pozvánka je určená pro jinou roli.");
  }

  for (let attempt = 0; attempt < maxMutationAttempts; attempt++) {
    const record = await loadRoom(db);
    const room = JSON.parse(record.snapshot);
    try {
      applyRoomAction(room, session.id, action);
    } catch (error) {
      throw new RequestError(409, error.message);
    }
    const result = await db.prepare("UPDATE shared_room SET version = version + 1, snapshot = ? WHERE id = ? AND version = ?")
      .bind(JSON.stringify(room), roomRecord, record.version).run();
    if (result.meta.changes === 1) return json(snapshotFor(room, session, env));
  }
  throw new RequestError(409, "Ostatní hráči právě změnili hru. Zkus akci znovu.");
}

export function createWebGame(assets, { secureCookies = true } = {}) {
  return {
    async fetch(request, env) {
      const pathname = new URL(request.url).pathname;
      try {
        if (pathname === "/api/access" || pathname === "/api/room") {
          if (request.method !== "POST" && !(pathname === "/api/room" && request.method === "GET")) {
            return json({ error: "Tato metoda není povolená." }, 405, {
              Allow: pathname === "/api/room" ? "GET, POST" : "POST",
            });
          }
          requireConfig(env);
          return await (pathname === "/api/access" ? grantAccess(request, env, secureCookies) : sharedRoom(request, env));
        }

        const route = pathname === "/" ? "/index.html" : pathname;
        const asset = assets.get(route);
        if (!asset) return new Response("Stránka nebyla nalezena.", { status: 404 });
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
        }
        return new Response(request.method === "HEAD" ? null : asset.body, {
          headers: {
            "Content-Type": asset.type,
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          },
        });
      } catch (error) {
        if (error instanceof RequestError) return json({ error: error.message, code: error.code }, error.status);
        console.error("Herní server:", error.message);
        return json({ error: "Společná hra teď není dostupná." }, 503);
      }
    },
  };
}
