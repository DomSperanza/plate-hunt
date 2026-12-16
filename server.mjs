// Plate Hunt server: a tiny JSON API + live updates (Server-Sent Events) +
// static files. No dependencies: Node's built-in http and SQLite.
//
// Environment:
//   PORT      (default 3000)
//   DATA_DIR  where plate-hunt.db lives (default ./data)

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { REGION_BY_CODE } from "./public/regions.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");

// Overload protection (override with environment variables if ever needed).
// Trips last a whole road trip, so old ones are never cleared automatically;
// instead new trips are refused once the ceiling is reached.
export const DEFAULT_LIMITS = {
  maxTrips: Number(process.env.MAX_TRIPS || 5000),
  maxStreams: Number(process.env.MAX_STREAMS || 3000),             // live connections in total
  maxStreamsPerIp: Number(process.env.MAX_STREAMS_PER_IP || 40),   // per home/office network
};

const LIMITS = {
  bodyBytes: 4096,
  tripName: 40,
  playerName: 24,
  playersPerTrip: 12,
  tripsPerIpPerHour: 20,
};
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
// Player colours: MUTCD traffic-sign colours (stop red, services blue,
// recreation brown, construction orange, school yellow-green, warning yellow,
// incident pink, toll purple, reserved light blue, white, a coral, a teal).
const COLORS = ["#c8102e", "#0055a4", "#6f4e37", "#ff8200", "#c4d600", "#ffcd00",
  "#ff4f9a", "#6d2077", "#4fa9e0", "#ffffff", "#ff7f6b", "#00a3ad"];

// ---- database ----------------------------------------------------------------

export function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS trips (
      code        TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS players (
      id          TEXT PRIMARY KEY,
      trip_code   TEXT NOT NULL REFERENCES trips(code) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      color       TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS players_trip_name ON players(trip_code, name COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS spots (
      trip_code   TEXT NOT NULL REFERENCES trips(code) ON DELETE CASCADE,
      region      TEXT NOT NULL,
      player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      spotted_at  INTEGER NOT NULL,
      PRIMARY KEY (trip_code, region)
    );
  `);
  return db;
}

// ---- helpers -----------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cleanName(value, max, what) {
  const s = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!s) throw new HttpError(400, `${what} is required`);
  if (s.length > max) throw new HttpError(400, `${what} must be ${max} characters or fewer`);
  return s;
}

function newCode() {
  const bytes = crypto.randomBytes(6);
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

const normalizeCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > LIMITS.bodyBytes) {
        reject(new HttpError(413, "Request too large"));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Body must be JSON"));
      }
    });
    req.on("error", reject);
  });
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function sendFile(res, file) {
  const type = CONTENT_TYPES[path.extname(file)];
  fs.readFile(file, (err, data) => {
    if (err || !type) return sendJson(res, 404, { error: "Not found" });
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": type, "Cache-Control": "no-cache" });
    res.end(data);
  });
}

// ---- app ---------------------------------------------------------------------

export function createApp({ db, now = () => Date.now(), limits = DEFAULT_LIMITS }) {
  const q = {
    countTrips: db.prepare("SELECT count(*) AS n FROM trips"),
    insertTrip: db.prepare("INSERT INTO trips (code, name, created_at) VALUES (?, ?, ?)"),
    getTrip: db.prepare("SELECT code, name, created_at AS createdAt FROM trips WHERE code = ?"),
    insertPlayer: db.prepare("INSERT INTO players (id, trip_code, name, color, created_at) VALUES (?, ?, ?, ?, ?)"),
    getPlayers: db.prepare("SELECT id, name, color, created_at AS joinedAt FROM players WHERE trip_code = ? ORDER BY created_at, rowid"),
    getPlayerByName: db.prepare("SELECT id, name, color, created_at AS joinedAt FROM players WHERE trip_code = ? AND name = ? COLLATE NOCASE"),
    getPlayer: db.prepare("SELECT id, name, color FROM players WHERE id = ? AND trip_code = ?"),
    getSpots: db.prepare("SELECT region, player_id AS playerId, spotted_at AS spottedAt FROM spots WHERE trip_code = ? ORDER BY spotted_at"),
    getSpot: db.prepare("SELECT region, player_id AS playerId, spotted_at AS spottedAt FROM spots WHERE trip_code = ? AND region = ?"),
    insertSpot: db.prepare("INSERT OR IGNORE INTO spots (trip_code, region, player_id, spotted_at) VALUES (?, ?, ?, ?)"),
    deleteSpot: db.prepare("DELETE FROM spots WHERE trip_code = ? AND region = ?"),
  };

  // Live updates: trip code -> set of open SSE responses.
  const listeners = new Map();
  const perIp = new Map(); // client IP -> open live connections
  let streamCount = 0;
  function broadcast(code, event) {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of listeners.get(code) || []) res.write(payload);
  }
  const heartbeat = setInterval(() => {
    // Cloudflare closes idle connections after ~100s; a comment line keeps them open.
    for (const set of listeners.values()) for (const res of set) res.write(": ping\n\n");
  }, 25_000);
  heartbeat.unref();

  // Simple in-memory limit on trip creation per client IP.
  const created = new Map();
  function checkCreateRate(ip) {
    const hourAgo = now() - 3_600_000;
    const recent = (created.get(ip) || []).filter((t) => t > hourAgo);
    if (recent.length >= LIMITS.tripsPerIpPerHour) throw new HttpError(429, "Too many new trips; try again later");
    recent.push(now());
    created.set(ip, recent);
  }

  function requireTrip(code) {
    const trip = q.getTrip.get(normalizeCode(code));
    if (!trip) throw new HttpError(404, "No trip with that code");
    return trip;
  }

  function requirePlayer(trip, playerId) {
    const player = typeof playerId === "string" ? q.getPlayer.get(playerId, trip.code) : null;
    if (!player) throw new HttpError(403, "Join this trip first");
    return player;
  }

  function addPlayer(trip, rawName) {
    const name = cleanName(rawName, LIMITS.playerName, "Your name");
    // Same name again (any case) = same person rejoining, e.g. on another phone.
    const existing = q.getPlayerByName.get(trip.code, name);
    if (existing) return { player: existing, isNew: false };
    const players = q.getPlayers.all(trip.code);
    if (players.length >= LIMITS.playersPerTrip) throw new HttpError(409, "This trip is full");
    const used = new Set(players.map((p) => p.color));
    const color = COLORS.find((c) => !used.has(c)) || COLORS[players.length % COLORS.length];
    const player = { id: crypto.randomUUID(), name, color, joinedAt: now() };
    q.insertPlayer.run(player.id, trip.code, name, color, player.joinedAt);
    return { player, isNew: true };
  }

  const tripState = (trip) => ({
    trip,
    players: q.getPlayers.all(trip.code),
    spots: q.getSpots.all(trip.code),
  });

  async function api(req, res, url, ip) {
    const parts = url.pathname.split("/").filter(Boolean); // ["api", "trips", code, ...]
    const method = req.method;

    if (parts.length === 2 && parts[1] === "trips" && method === "POST") {
      const body = await readBody(req);
      const name = cleanName(body.name, LIMITS.tripName, "Trip name");
      checkCreateRate(ip);
      if (q.countTrips.get().n >= limits.maxTrips) throw new HttpError(503, "Plate Hunt is full right now. Please try again later.");
      let code;
      do code = newCode(); while (q.getTrip.get(code));
      q.insertTrip.run(code, name, now());
      const trip = q.getTrip.get(code);
      const { player } = addPlayer(trip, body.playerName);
      return sendJson(res, 201, { ...tripState(trip), me: player });
    }

    if (parts[1] !== "trips" || parts.length < 3) throw new HttpError(404, "Not found");
    const trip = requireTrip(parts[2]);

    if (parts.length === 3 && method === "GET") return sendJson(res, 200, tripState(trip));

    if (parts.length === 4 && parts[3] === "players" && method === "POST") {
      const body = await readBody(req);
      const { player, isNew } = addPlayer(trip, body.name);
      if (isNew) broadcast(trip.code, { type: "player", player });
      return sendJson(res, isNew ? 201 : 200, { ...tripState(trip), me: player });
    }

    if (parts.length === 4 && parts[3] === "events" && method === "GET") {
      if (streamCount >= limits.maxStreams) throw new HttpError(503, "Plate Hunt is very busy right now. Retrying shortly.");
      if ((perIp.get(ip) || 0) >= limits.maxStreamsPerIp) throw new HttpError(429, "Too many Plate Hunt screens open on your network. Close some tabs.");
      streamCount += 1;
      perIp.set(ip, (perIp.get(ip) || 0) + 1);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write("retry: 3000\n\n");
      if (!listeners.has(trip.code)) listeners.set(trip.code, new Set());
      listeners.get(trip.code).add(res);
      req.on("close", () => {
        streamCount -= 1;
        const left = (perIp.get(ip) || 1) - 1;
        if (left) perIp.set(ip, left);
        else perIp.delete(ip);
        const set = listeners.get(trip.code);
        set?.delete(res);
        if (set && !set.size) listeners.delete(trip.code);
      });
      return;
    }

    if (parts.length === 5 && parts[3] === "spots") {
      const region = parts[4].toUpperCase();
      if (!REGION_BY_CODE.has(region)) throw new HttpError(400, "Unknown state or province");
      const body = await readBody(req);
      const player = requirePlayer(trip, body.playerId);

      if (method === "PUT") {
        // First spotter wins; repeating a spot is harmless (offline retries).
        const at = Number.isFinite(body.spottedAt) ? Math.min(body.spottedAt, now()) : now();
        const { changes } = q.insertSpot.run(trip.code, region, player.id, at);
        const spot = q.getSpot.get(trip.code, region);
        if (changes) broadcast(trip.code, { type: "spot", spot });
        return sendJson(res, changes ? 201 : 200, { spot });
      }
      if (method === "DELETE") {
        const { changes } = q.deleteSpot.run(trip.code, region);
        if (changes) broadcast(trip.code, { type: "unspot", region, by: player.id });
        return sendJson(res, 200, { region, removed: Boolean(changes) });
      }
    }

    throw new HttpError(404, "Not found");
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const ip = String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "");
    try {
      if (url.pathname === "/healthz") return sendJson(res, 200, { ok: true, streams: streamCount });
      if (url.pathname.startsWith("/api/")) return await api(req, res, url, ip);
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed");

      if (url.pathname === "/") return sendFile(res, path.join(PUBLIC_DIR, "index.html"));
      if (/^\/t\/[A-Za-z0-9]{4,12}\/?$/.test(url.pathname)) return sendFile(res, path.join(PUBLIC_DIR, "trip.html"));
      let decoded;
      try {
        decoded = decodeURIComponent(url.pathname);
      } catch {
        throw new HttpError(404, "Not found");
      }
      const file = path.normalize(path.join(PUBLIC_DIR, decoded));
      if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, "Not found");
      return sendFile(res, file);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: "Something went wrong" });
      else res.end();
    }
  }

  function close() {
    clearInterval(heartbeat);
    for (const set of listeners.values()) for (const res of set) res.end();
    listeners.clear();
  }

  return { handle, close };
}

// ---- main --------------------------------------------------------------------

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openDb(path.join(DATA_DIR, "plate-hunt.db"));
  const app = createApp({ db });
  const server = http.createServer(app.handle);
  server.listen(PORT, () => console.log(`Plate Hunt listening on :${PORT}, data in ${DATA_DIR}`));

  const shutdown = () => {
    app.close();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
