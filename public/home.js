import { api, myTrips, rememberTrip } from "/store.mjs";

const listEl = document.getElementById("trip-list");
const trips = Object.entries(myTrips()).sort((a, b) => b[1].lastOpened - a[1].lastOpened);
if (trips.length) {
  document.getElementById("my-trips").hidden = false;
  listEl.replaceChildren(...trips.map(([code, t]) => {
    const a = document.createElement("a");
    a.href = `/t/${code}`;
    const name = document.createElement("span");
    name.textContent = `${t.tripName || "Trip"} · as ${t.playerName}`;
    const c = document.createElement("span");
    c.className = "code";
    c.textContent = code;
    a.append(name, c);
    return a;
  }));
}

function busy(form, on) {
  form.querySelector("button").disabled = on;
}

document.getElementById("create-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const errEl = document.getElementById("create-error");
  errEl.textContent = "";
  busy(form, true);
  try {
    const data = await api("/api/trips", {
      method: "POST",
      body: { name: form.elements.name.value, playerName: form.elements.playerName.value },
    });
    rememberTrip(data.trip.code, { playerId: data.me.id, playerName: data.me.name, tripName: data.trip.name });
    location.href = `/t/${data.trip.code}?new=1`;
  } catch (err) {
    errEl.textContent = err.message;
    busy(form, false);
  }
});

document.getElementById("join-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = e.currentTarget.elements.code.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 4) {
    document.getElementById("join-error").textContent = "Enter the code from the trip's host";
    return;
  }
  location.href = `/t/${code}`;
});
