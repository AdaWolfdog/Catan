import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { applyRoomAction, createRoom, roomView } from './room.js';

const room = createRoom();
const cookieName = 'tabletop_device';
const cookieSecret = randomBytes(32);
const maxBodyBytes = 16 * 1024;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/rules.html', ['rules.html', 'text/html']],
  ['/host.html', ['host.html', 'text/html']],
  ['/player.html', ['player.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/player.js', ['player.js', 'text/javascript']],
  ['/room-ui.js', ['room-ui.js', 'text/javascript']],
  ['/room.js', ['room.js', 'text/javascript']],
  ['/board.js', ['board.js', 'text/javascript']],
  ['/game.js', ['game.js', 'text/javascript']],
  ['/map-view.js', ['map-view.js', 'text/javascript']],
  ['/scoring.js', ['scoring.js', 'text/javascript']],
]);

function signDeviceId(id) {
  return createHmac('sha256', cookieSecret).update(id).digest('hex');
}

function deviceId(request, response) {
  const cookie = (request.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const token = cookie?.slice(cookieName.length + 1);
  const match = token?.match(/^([a-f0-9-]{36})\.([a-f0-9]{64})$/);
  if (match) {
    const [, id, signature] = match;
    if (timingSafeEqual(Buffer.from(signature), Buffer.from(signDeviceId(id)))) return id;
  }

  const id = randomUUID();
  response.setHeader('Set-Cookie',
    `${cookieName}=${id}.${signDeviceId(id)}; Path=/; Max-Age=86400; HttpOnly; SameSite=Strict`);
  return id;
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function requestError(status, message) {
  return Object.assign(new Error(message), { status });
}

function readAction(request) {
  if (Number(request.headers['content-length']) > maxBodyBytes) {
    request.resume();
    return Promise.reject(requestError(413, 'Request body is too large.'));
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('error', reject);
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        chunks.length = 0;
        reject(requestError(413, 'Request body is too large.'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (size > maxBodyBytes) return;
      let action;
      try {
        action = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        reject(requestError(400, 'Request body must be valid JSON.'));
        return;
      }
      if (!action || typeof action !== 'object' || Array.isArray(action)) {
        reject(requestError(400, 'Request body must be a JSON object.'));
        return;
      }
      resolve(action);
    });
  });
}

async function handleRoom(request, response) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST');
    sendJson(response, 405, { error: 'Method not allowed.' });
    return;
  }
  const origin = request.headers.origin;
  if (origin && origin !== `http://${request.headers.host}`) {
    sendJson(response, 403, { error: 'Open the game from this server to use the room.' });
    return;
  }
  if (request.method === 'GET') {
    sendJson(response, 200, roomView(room, deviceId(request, response)));
    return;
  }
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    sendJson(response, 415, { error: 'Use application/json for room actions.' });
    return;
  }

  try {
    const action = await readAction(request);
    sendJson(response, 200, applyRoomAction(room, deviceId(request, response), action));
  } catch (error) {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status : 409;
    if (!response.destroyed) sendJson(response, status, { error: error.message });
  }
}

async function handleStatic(request, response, pathname) {
  const file = staticFiles.get(pathname);
  if (!file) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found.');
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Method not allowed.');
    return;
  }
  const [filename, mimeType] = file;
  let contents;
  try {
    contents = await readFile(new URL(filename, import.meta.url));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found.');
    return;
  }
  response.writeHead(200, {
    'Content-Type': `${mimeType}; charset=utf-8`,
    'Content-Length': contents.length,
    'Cache-Control': 'no-cache',
  });
  response.end(request.method === 'HEAD' ? undefined : contents);
}

const server = createServer(async (request, response) => {
  const pathname = request.url.split('?')[0];
  response.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (pathname === '/api/room') await handleRoom(request, response);
    else await handleStatic(request, response, pathname);
  } catch (error) {
    console.error(error);
    if (response.destroyed || response.headersSent) return;
    if (pathname === '/api/room') {
      sendJson(response, 500, { error: 'The room is unavailable.' });
    } else {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('The game page is unavailable.');
    }
  }
});

server.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () => {
  const { port } = server.address();
  console.log(`Game server ready at http://localhost:${port}/`);
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) {
        console.log(`Open on devices on the same network: http://${address.address}:${port}/`);
      }
    }
  }
});
