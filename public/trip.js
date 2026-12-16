import { REGIONS, REGION_BY_CODE } from "/regions.mjs";
import { api, myTrips, rememberTrip } from "/store.mjs";

const code = location.pathname.split("/")[2].toUpperCase();
const $ = (id) => document.getElementById(id);
const PENDING_KEY = `plate-hunt.pending.${code}`;

// Server state, plus taps that haven't reached the server yet (offline).
let trip = null;
let players = new Map();   // id -> player
let spots = new Map();     // region -> { region, playerId, spottedAt }
let me = null;
let pending = loadPending(); // [{ op: "spot" | "unspot", region, spottedAt }]

function loadPending() {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY)) || [];
  } catch {
    return [];
  }
}
const savePending = () => localStorage.setItem(PENDING_KEY, JSON.stringify(pending));

// What to show: server spots with pending taps applied on top.
function visibleSpots() {
  const view = new Map(spots);
  for (const p of pending) {
    if (p.op === "spot" && !view.has(p.region)) view.set(p.region, { region: p.region, playerId: me.id, spottedAt: p.spottedAt, pending: true });
    if (p.op === "unspot") view.delete(p.region);
  }
  return view;
}

// ---- rendering ---------------------------------------------------------------

const tiles = new Map(); // region -> button

function buildMap() {
  for (const r of REGIONS) {
    const b = document.createElement("button");
    b.className = "tile";
    b.textContent = r.short || r.code;
    b.dataset.region = r.code;
    b.addEventListener("click", () => tapRegion(r.code));
    if (r.country === "US") {
      b.style.gridColumn = String(r.x + 1);
      b.style.gridRow = String(r.y + 1);
      $("us-map").appendChild(b);
    } else {
      $("ca-list").appendChild(b);
    }
    tiles.set(r.code, b);
  }
}

// Black or white text, whichever reads better on a sign colour.
function readableOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? "#111111" : "#ffffff";
}

function timeLabel(ms) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date().toDateString() === d.toDateString();
  return today ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

function render() {
  const view = visibleSpots();

  for (const [region, b] of tiles) {
    const s = view.get(region);
    const r = REGION_BY_CODE.get(region);
    b.classList.toggle("found", Boolean(s));
    b.classList.toggle("pending", Boolean(s?.pending));
    const color = s ? players.get(s.playerId)?.color || "#ffcd00" : "";
    b.style.backgroundColor = color;
    b.style.color = color ? readableOn(color) : "";
    b.title = s ? `${r.name}: spotted by ${players.get(s.playerId)?.name || "someone"}` : r.name;
    b.setAttribute("aria-label", b.title);
    b.setAttribute("aria-pressed", String(Boolean(s)));
  }

  const total = REGIONS.length;
  const found = view.size;
  const usTotal = REGIONS.filter((r) => r.country === "US").length;
  const usFound = [...view.keys()].filter((c) => REGION_BY_CODE.get(c).country === "US").length;
  $("count").textContent = `${found} / ${total} found`;
  $("bar").style.width = `${(100 * found) / total}%`;
  $("count-detail").textContent = `${usFound} of ${usTotal} US (incl. DC) · ${found - usFound} of ${total - usTotal} Canada`;

  const counts = new Map();
  for (const s of view.values()) counts.set(s.playerId, (counts.get(s.playerId) || 0) + 1);
  const ranked = [...players.values()].sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || a.joinedAt - b.joinedAt);
  $("players").replaceChildren(...ranked.map((p) => {
    const row = document.createElement("div");
    row.className = "player";
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = p.color;
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = p.name;
    if (p.id === me.id) {
      const you = document.createElement("span");
      you.className = "you";
      you.textContent = " (you)";
      name.appendChild(you);
    }
    const n = document.createElement("span");
    n.className = "n";
    n.textContent = String(counts.get(p.id) || 0);
    row.append(dot, name, n);
    return row;
  }));

  const recent = [...view.values()].sort((a, b) => b.spottedAt - a.spottedAt).slice(0, 10);
  $("feed-empty").hidden = recent.length > 0;
  $("feed").replaceChildren(...recent.map((s) => {
    const li = document.createElement("li");
    const p = players.get(s.playerId);
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.cssText = `width:10px;height:10px;border-radius:50%;flex:none;background:${p?.color || "var(--accent)"}`;
    const text = document.createElement("span");
    text.textContent = `${p?.name || "Someone"} spotted ${REGION_BY_CODE.get(s.region).name}`;
    const when = document.createElement("span");
    when.className = "when";
    when.textContent = s.pending ? "waiting to sync" : timeLabel(s.spottedAt);
    li.append(dot, text, when);
    return li;
  }));

  const offline = $("offline");
  offline.hidden = pending.length === 0;
  offline.textContent = `No connection: ${pending.length} ${pending.length === 1 ? "change" : "changes"} will sync when you're back online.`;
}

let toastTimer;
function toast(msg) {
  $("toast").textContent = msg;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 1800);
}

function flash(region) {
  const b = tiles.get(region);
  b.classList.remove("flash");
  void b.offsetWidth;
  b.classList.add("flash");
}

// ---- actions -----------------------------------------------------------------

let detailRegion = null;

function tapRegion(region) {
  const s = visibleSpots().get(region);
  const r = REGION_BY_CODE.get(region);
  if (!s) {
    queue({ op: "spot", region, spottedAt: Date.now() });
    flash(region);
    toast(`${r.name} spotted!`);
    return;
  }
  detailRegion = region;
  const who = players.get(s.playerId);
  $("detail-title").textContent = r.name;
  $("detail-sub").textContent = s.pending
    ? "You spotted this. It will sync when you're back online."
    : `Spotted by ${who?.name || "someone"} at ${timeLabel(s.spottedAt)}.`;
  $("detail").showModal();
}

$("detail-close").addEventListener("click", () => $("detail").close());
$("detail-undo").addEventListener("click", () => {
  $("detail").close();
  if (detailRegion) queue({ op: "unspot", region: detailRegion });
});

function queue(change) {
  // A spot followed by an unspot of the same region (or vice versa) cancels out.
  const i = pending.findIndex((p) => p.region === change.region);
  if (i >= 0) pending.splice(i, 1);
  else pending.push(change);
  savePending();
  render();
  flush();
}

let flushing = false;
async function flush() {
  if (flushing || !pending.length || !me) return;
  flushing = true;
  try {
    while (pending.length) {
      const p = pending[0];
      try {
        const data = await api(`/api/trips/${code}/spots/${p.region}`, {
          method: p.op === "spot" ? "PUT" : "DELETE",
          body: { playerId: me.id, spottedAt: p.spottedAt },
        });
        if (p.op === "spot") spots.set(p.region, data.spot);
        else spots.delete(p.region);
      } catch (err) {
        if (!err.status) break; // network down: keep it and try again later
        // Server said no (e.g. region gone): drop it rather than retry forever.
        console.warn("dropped change", p, err.message);
      }
      pending.shift();
      savePending();
    }
  } finally {
    flushing = false;
    render();
  }
}

setInterval(flush, 5000);
window.addEventListener("online", flush);

// ---- live updates ------------------------------------------------------------

function applyState(data) {
  trip = data.trip;
  players = new Map(data.players.map((p) => [p.id, p]));
  spots = new Map(data.spots.map((s) => [s.region, s]));
}

function setStatus(kind, text) {
  $("status").className = `status ${kind}`;
  $("status").textContent = text;
}

function connect() {
  const es = new EventSource(`/api/trips/${code}/events`);
  es.onopen = async () => {
    setStatus("live", "Live");
    // Catch up on anything missed while disconnected.
    try {
      applyState(await api(`/api/trips/${code}`));
      render();
    } catch { /* next reconnect will retry */ }
    flush();
  };
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) {
      // The server turned us away (busy, or too many screens on this network).
      setStatus("offline", "Busy, retrying…");
      setTimeout(connect, 10_000);
    } else {
      setStatus("offline", "Reconnecting…");
    }
  };
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === "player") players.set(ev.player.id, ev.player);
    if (ev.type === "spot" && !spots.has(ev.spot.region)) {
      spots.set(ev.spot.region, ev.spot);
      if (ev.spot.playerId !== me.id) {
        flash(ev.spot.region);
        toast(`${players.get(ev.spot.playerId)?.name || "Someone"} spotted ${REGION_BY_CODE.get(ev.spot.region).name}!`);
      }
    }
    if (ev.type === "unspot") spots.delete(ev.region);
    render();
  };
}

// ---- start -------------------------------------------------------------------

function showTrip() {
  document.title = `${trip.name} · Plate Hunt`;
  $("trip-name").textContent = trip.name;
  $("trip-code").textContent = trip.code;
  $("join-view").hidden = true;
  $("trip-view").hidden = false;
  if (new URLSearchParams(location.search).has("new")) {
    $("share-hint").hidden = false;
    history.replaceState(null, "", `/t/${code}`);
  }
  render();
  connect();
}

$("share").addEventListener("click", async () => {
  const url = `${location.origin}/t/${code}`;
  const text = `Join our Plate Hunt road trip "${trip.name}" with code ${code}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: "Plate Hunt", text, url });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}: ${url}`);
    toast("Link copied");
  } catch {
    prompt("Copy this link:", url);
  }
});

$("join-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  form.querySelector("button").disabled = true;
  $("join-error").textContent = "";
  try {
    const data = await api(`/api/trips/${code}/players`, { method: "POST", body: { name: form.elements.playerName.value } });
    me = data.me;
    applyState(data);
    rememberTrip(code, { playerId: me.id, playerName: me.name, tripName: trip.name });
    showTrip();
  } catch (err) {
    $("join-error").textContent = err.message;
    form.querySelector("button").disabled = false;
  }
});

async function start() {
  buildMap();
  const saved = myTrips()[code];
  let data;
  try {
    data = await api(`/api/trips/${code}`);
  } catch (err) {
    if (err.status === 404) {
      $("missing").hidden = false;
      setStatus("", "");
      return;
    }
    setStatus("offline", "Offline");
    $("missing").hidden = false;
    $("missing").querySelector("h2").textContent = "Can't reach Plate Hunt";
    $("missing").querySelector("p").textContent = "Check your connection and reload.";
    return;
  }
  applyState(data);
  me = saved && players.get(saved.playerId);
  if (me) {
    rememberTrip(code, { playerId: me.id, playerName: me.name, tripName: trip.name });
    showTrip();
  } else {
    setStatus("", "");
    $("join-title").textContent = `Join "${trip.name}"`;
    $("join-view").hidden = false;
    $("join-form").elements.playerName.focus();
  }
}

start();
