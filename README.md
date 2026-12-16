# Plate Hunt

A road trip game for the whole car: spot license plates from all 50 US states,
DC and Canada's 13 provinces and territories. One person starts a trip and
shares its code; everyone who joins sees the same map fill in live.

Live at **https://plates.dvssolutionsllc.com**.

## How it works

- **Server**: [server.mjs](server.mjs), a small Node.js server with no
  dependencies. It uses Node's built-in `http` and SQLite (`node:sqlite`, Node
  22.13+).
- **Database**: one SQLite file, `plate-hunt.db`, holding trips, players and
  spots. In Docker it lives in the `plate-hunt-data` volume, so it survives
  rebuilds and redeploys.
- **Live updates**: each trip page holds a Server-Sent Events connection
  (`/api/trips/<code>/events`). The server pushes every spot, unspot and new
  player to everyone in the trip. A comment line every 25 seconds keeps
  Cloudflare from closing idle connections.
- **Bad signal**: taps made without a connection show right away. They're saved
  on the phone and sent when the connection returns. If two people spot the same
  state, the first spotter keeps it.
- **No accounts**: you join a trip by typing a name. Using the same name again
  on another device (any capitalization) makes you the same player.

| API | |
|---|---|
| `POST /api/trips` `{name, playerName}` | Start a trip; returns its 6-character code |
| `GET /api/trips/:code` | Trip, players and spots |
| `POST /api/trips/:code/players` `{name}` | Join (or rejoin by name) |
| `PUT /api/trips/:code/spots/:region` `{playerId, spottedAt?}` | Spot a plate (`OH`, `CA-ON`, …) |
| `DELETE /api/trips/:code/spots/:region` `{playerId}` | Unmark |
| `GET /api/trips/:code/events` | Live updates (SSE) |

Limits: names of 24 characters or fewer, 12 players per trip, 20 new trips per
hour per IP address.

## Develop

```bash
make dev    # http://localhost:3000, restarts on changes (data in ./data)
make test   # API tests
```

## Deploy

**Pushing to `main` deploys automatically.** The home server checks GitHub
every minute and rebuilds when `main` changes. A failed build leaves the
previous version running.

```bash
git push          # live within about a minute
make deploy       # push and deploy right away
make deploy-log   # recent deploys
make backup       # download a copy of the live database to backups/
```

The container joins the shared `edge` Docker network as `plate-hunt`. The
shared Cloudflare Tunnel (see the server-infra repo) routes
`plates.dvssolutionsllc.com` to `http://plate-hunt:3000`. On Tailscale it's also
reachable at http://dvs-server:8081.
