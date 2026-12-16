import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { openDb, createApp } from "../server.mjs";

let server, base, app;

before(async () => {
  app = createApp({ db: openDb(":memory:") });
  server = http.createServer(app.handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  app.close();
  server.closeAllConnections();
  server.close();
});

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function newTrip(name = "Test trip", playerName = "Dom", ip = "1.1.1.1") {
  const { status, data } = await call("POST", "/api/trips", { name, playerName }, { "cf-connecting-ip": ip });
  assert.equal(status, 201);
  return data;
}

test("create a trip: returns a 6-character code, the trip and its first player", async () => {
  const data = await newTrip("  Beach   run ", "Dom");
  assert.match(data.trip.code, /^[A-HJKMNP-Z2-9]{6}$/);
  assert.equal(data.trip.name, "Beach run");
  assert.equal(data.me.name, "Dom");
  assert.equal(data.players.length, 1);
  assert.deepEqual(data.spots, []);
});

test("trip names and player names are validated", async () => {
  assert.equal((await call("POST", "/api/trips", { name: "", playerName: "Dom" })).status, 400);
  assert.equal((await call("POST", "/api/trips", { name: "x".repeat(41), playerName: "Dom" })).status, 400);
  assert.equal((await call("POST", "/api/trips", { name: "Trip", playerName: "   " })).status, 400);
  const bad = await fetch(base + "/api/trips", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{nope" });
  assert.equal(bad.status, 400);
});

test("joining: new names get a new colour, the same name (any case) rejoins", async () => {
  const { trip, me: host } = await newTrip();
  const a = await call("POST", `/api/trips/${trip.code}/players`, { name: "Alex" });
  assert.equal(a.status, 201);
  assert.notEqual(a.data.me.color, host.color);
  const again = await call("POST", `/api/trips/${trip.code}/players`, { name: "aLEX" });
  assert.equal(again.status, 200);
  assert.equal(again.data.me.id, a.data.me.id);
  assert.equal(again.data.players.length, 2);
});

test("codes are case-insensitive and unknown codes are 404", async () => {
  const { trip } = await newTrip();
  assert.equal((await call("GET", `/api/trips/${trip.code.toLowerCase()}`)).status, 200);
  assert.equal((await call("GET", "/api/trips/ZZZZZZ")).status, 404);
});

test("spotting: first spotter wins, repeats are harmless, anyone in the trip can unmark", async () => {
  const { trip, me: dom } = await newTrip();
  const { data: { me: alex } } = await call("POST", `/api/trips/${trip.code}/players`, { name: "Alex" });

  const first = await call("PUT", `/api/trips/${trip.code}/spots/oh`, { playerId: dom.id });
  assert.equal(first.status, 201);
  assert.equal(first.data.spot.region, "OH");
  assert.equal(first.data.spot.playerId, dom.id);

  const second = await call("PUT", `/api/trips/${trip.code}/spots/OH`, { playerId: alex.id });
  assert.equal(second.status, 200);
  assert.equal(second.data.spot.playerId, dom.id, "Alex can't steal Dom's spot");

  const canada = await call("PUT", `/api/trips/${trip.code}/spots/CA-ON`, { playerId: alex.id });
  assert.equal(canada.status, 201);

  const state = await call("GET", `/api/trips/${trip.code}`);
  assert.deepEqual(state.data.spots.map((s) => s.region).sort(), ["CA-ON", "OH"]);

  const del = await call("DELETE", `/api/trips/${trip.code}/spots/OH`, { playerId: alex.id });
  assert.equal(del.data.removed, true);
  const delAgain = await call("DELETE", `/api/trips/${trip.code}/spots/OH`, { playerId: alex.id });
  assert.equal(delAgain.data.removed, false);
});

test("spotting needs a real region and a player from this trip", async () => {
  const { trip, me } = await newTrip();
  const other = await newTrip("Other", "Sam");
  assert.equal((await call("PUT", `/api/trips/${trip.code}/spots/XX`, { playerId: me.id })).status, 400);
  assert.equal((await call("PUT", `/api/trips/${trip.code}/spots/OH`, {})).status, 403);
  assert.equal((await call("PUT", `/api/trips/${trip.code}/spots/OH`, { playerId: other.me.id })).status, 403);
});

test("offline spots keep their time, but never a time in the future", async () => {
  const { trip, me } = await newTrip();
  const past = Date.now() - 3_600_000;
  const a = await call("PUT", `/api/trips/${trip.code}/spots/TX`, { playerId: me.id, spottedAt: past });
  assert.equal(a.data.spot.spottedAt, past);
  const b = await call("PUT", `/api/trips/${trip.code}/spots/CA`, { playerId: me.id, spottedAt: Date.now() + 1e9 });
  assert.ok(b.data.spot.spottedAt <= Date.now());
});

test("a trip holds at most 12 players", async () => {
  const { trip } = await newTrip();
  for (let i = 2; i <= 12; i++) {
    assert.equal((await call("POST", `/api/trips/${trip.code}/players`, { name: `P${i}` })).status, 201);
  }
  assert.equal((await call("POST", `/api/trips/${trip.code}/players`, { name: "P13" })).status, 409);
});

test("new trips are rate limited per IP", async () => {
  for (let i = 0; i < 20; i++) await newTrip("t", "p", "9.9.9.9");
  const res = await call("POST", "/api/trips", { name: "t", playerName: "p" }, { "cf-connecting-ip": "9.9.9.9" });
  assert.equal(res.status, 429);
  await newTrip("t", "p", "8.8.8.8"); // other people are unaffected
});

test("live updates: spots, unspots and new players are pushed to listeners", async () => {
  const { trip, me } = await newTrip();
  const events = [];
  const ac = new AbortController();
  const res = await fetch(`${base}/api/trips/${trip.code}/events`, { signal: ac.signal });
  assert.equal(res.headers.get("content-type"), "text/event-stream; charset=utf-8");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const reading = (async () => {
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (chunk.startsWith("data: ")) events.push(JSON.parse(chunk.slice(6)));
        }
      }
    } catch { /* aborted */ }
  })();

  await new Promise((r) => setTimeout(r, 50));
  await call("PUT", `/api/trips/${trip.code}/spots/FL`, { playerId: me.id });
  await call("PUT", `/api/trips/${trip.code}/spots/FL`, { playerId: me.id }); // repeat: no event
  await call("POST", `/api/trips/${trip.code}/players`, { name: "Jo" });
  await call("DELETE", `/api/trips/${trip.code}/spots/FL`, { playerId: me.id });
  await new Promise((r) => setTimeout(r, 100));
  ac.abort();
  await reading;

  assert.deepEqual(events.map((e) => e.type), ["spot", "player", "unspot"]);
  assert.equal(events[0].spot.region, "FL");
  assert.equal(events[1].player.name, "Jo");
});

test("pages and static files are served; paths outside public/ are not", async () => {
  const home = await fetch(base + "/");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Plate Hunt/);
  const trip = await fetch(base + "/t/ABC234");
  assert.match(await trip.text(), /trip\.js/);
  const mod = await fetch(base + "/regions.mjs");
  assert.equal(mod.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal((await fetch(base + "/../server.mjs")).status, 404);
  assert.equal((await fetch(base + "/%2e%2e/server.mjs")).status, 404);
  assert.equal((await fetch(base + "/%E0%A4%A")).status, 404);
  assert.equal((await fetch(base + "/healthz")).status, 200);
});
