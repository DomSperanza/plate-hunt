import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { openDb, createApp } from "../server.mjs";

async function boot(limits) {
  const app = createApp({ db: openDb(":memory:"), limits });
  const server = http.createServer(app.handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, body, ip = "198.51.100.1") => {
    const res = await fetch(base + p, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", "cf-connecting-ip": ip }, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const open = async (code, ip) => {
    const ac = new AbortController();
    const res = await fetch(`${base}/api/trips/${code}/events`, { headers: { "cf-connecting-ip": ip }, signal: ac.signal });
    const body = res.status === 200 ? null : await res.json();
    return { status: res.status, error: body?.error, close: () => ac.abort() };
  };
  return { call, open, stop: async () => { app.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); } };
}
const settle = () => new Promise((r) => setTimeout(r, 50));

test("trip ceiling: new trips are refused once full; existing trips keep working", async () => {
  const s = await boot({ maxTrips: 2, maxStreams: 100, maxStreamsPerIp: 100 });
  const a = await s.call("/api/trips", { name: "A", playerName: "Dom" });
  await s.call("/api/trips", { name: "B", playerName: "Dom" }, "198.51.100.2");
  const full = await s.call("/api/trips", { name: "C", playerName: "Dom" }, "198.51.100.3");
  assert.equal(full.status, 503);
  assert.match(full.data.error, /full/);
  assert.equal((await s.call(`/api/trips/${a.data.trip.code}`)).status, 200, "old trips are untouched");
  await s.stop();
});

test("live connections: capped per network and in total; closing frees the slot", async () => {
  const s = await boot({ maxTrips: 100, maxStreams: 3, maxStreamsPerIp: 2 });
  const code = (await s.call("/api/trips", { name: "Trip", playerName: "Dom" })).data.trip.code;
  const one = await s.open(code, "203.0.113.1");
  const two = await s.open(code, "203.0.113.1");
  const third = await s.open(code, "203.0.113.1");
  assert.deepEqual([one.status, two.status, third.status], [200, 200, 429]);
  assert.match(third.error, /Too many Plate Hunt screens/);
  const other = await s.open(code, "203.0.113.2");
  assert.equal(other.status, 200);
  assert.equal((await s.open(code, "203.0.113.3")).status, 503, "total cap reached");
  one.close();
  await settle();
  const again = await s.open(code, "203.0.113.1");
  assert.equal(again.status, 200, "closing a screen frees its slot");
  for (const x of [two, other, again]) x.close();
  await settle();
  assert.equal((await s.call("/healthz")).data.streams, 0, "all connections accounted for");
  await s.stop();
});
