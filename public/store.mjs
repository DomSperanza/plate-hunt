// What this browser remembers: which trips you're in and who you are in each.
// { [code]: { playerId, playerName, tripName, lastOpened } }
const KEY = "plate-hunt.trips";

export function myTrips() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

export function rememberTrip(code, info) {
  const all = myTrips();
  all[code] = { ...all[code], ...info, lastOpened: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(all));
}

export function forgetTrip(code) {
  const all = myTrips();
  delete all[code];
  localStorage.setItem(KEY, JSON.stringify(all));
}

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
