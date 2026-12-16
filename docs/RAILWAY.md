# Deploying on Railway

One service. The image in `railway/Dockerfile` builds the frontend, then runs the API on
`127.0.0.1` and a small front process on Railway's `PORT`. That front serves the app, proxies
`/api`, and serves `/mcp`. `docker compose` is unchanged: it still builds `api/Dockerfile` and
`web/Dockerfile`, and it does not read `railway.toml`.

```
browser  →  Railway HTTPS  →  :$PORT  front (railway/front.mjs)
                                 ├─ static app and /exercise-media
                                 ├─ /api/coach   coach REST, only if COACH_API_TOKEN is set
                                 ├─ /mcp         existing MCP handler
                                 └─ /api and /.well-known  →  127.0.0.1:$API_PORT  (api/server.js)
```

Start command: the image's `CMD`, `node railway/front.mjs`. Leave Railway's start command empty.
The process starts as root only long enough to give `/data` to the user `opengym`, then
runs as that user. The in-app Coach runtime is not in this image.

## Volume

Mount a Railway volume at **`/data`**.

That directory is `DATA_DIR`. It holds `db.json` (profiles and passkeys), `state-<uid>.json`
(routines, workouts, the plan), `secret` (session signing key), `uploads/` (photos and videos of
your own exercises), `vapid.json`, and `audit.log`. Lose `secret` and every session ends.

The catalogue stills and GIFs ship inside the image and are served from `/exercise-media/`.
They do not need the volume. Nothing is downloaded at start.

## Steps

1. New Railway project from this repository. `railway.toml` points the build at
   `railway/Dockerfile`.
2. Add a volume and set its mount path to `/data`.
3. Generate a domain (`*.up.railway.app`, or a custom domain).
4. Set the variables below. `PORT` is set by Railway. Do not set it yourself.
5. Deploy. Open the URL and create your profile with a passkey.
6. Open the app once after that so it syncs a document. The coach cannot write until that file exists.
7. Set `CLOSED_SIGNUP=1` and redeploy so a stranger cannot create a second profile.
8. Set `COACH_API_TOKEN` and give that value to the agent. See [COACH_API.md](COACH_API.md).

Passkeys are bound to the hostname. Set `RP_ID` and `ORIGIN` to the address you will actually
open before you create the passkey. Changing them later means registering the passkey again.

If you leave `RP_ID` and `ORIGIN` unset, the front fills them from `RAILWAY_PUBLIC_DOMAIN`
(`https://<that host>`). A custom domain added afterwards is not that variable. Set `RP_ID` and
`ORIGIN` to the custom hostname yourself.

## Variables

Set these on the service. The API process receives the same environment, so anything in
[`.env.example`](../.env.example) still applies (session length, audit log, and the rest).
The ones that matter here:

| Variable | Purpose |
|---|---|
| `PORT` | Railway sets this. The front listens on it. Do not set it. |
| `DATA_DIR` | Where profiles and history are stored. The image sets `/data`. Keep it equal to the volume mount. |
| `RP_ID` | Passkey hostname only, such as `myapp.up.railway.app`. No `https://`. |
| `ORIGIN` | Passkey origin, such as `https://myapp.up.railway.app`. |
| `RP_NAME` | Name shown in the passkey prompt. Default `openGym`. |
| `RAILWAY_PUBLIC_DOMAIN` | Injected by Railway. Used only when `RP_ID` or `ORIGIN` is unset. |
| `COACH_API_TOKEN` | Static bearer for the external agent. Unset: `/api/coach` is off and `/mcp` accepts only Settings tokens (`ogt_…`). |
| `COACH_UID` | Profile id the token acts as. Unset: the only profile, or the earliest if there are several. |
| `CLOSED_SIGNUP` | `1` refuses new profiles once one exists. The first profile can still be created. Sign-in keeps working. Default off. |
| `ALLOW_GUEST` | `0` hides "Continue without account". Guest data never reaches the server, but on a public URL the button is the wrong door. |
| `TRUST_PROXY` | The front sets this to `1` when you leave it unset. Railway's edge puts the client in `X-Real-IP` and rebuilds `X-Forwarded-For` without a stable order, so the front sends one `X-Forwarded-For` entry: `X-Real-IP` when it is set, otherwise the last forwarded hop, otherwise the socket peer. `X-Real-IP` and `CF-Connecting-IP` are not forwarded. |
| `API_PORT` | Port the API uses inside the container. Default `3000`. Only the front can reach it. |
| `API_TOKENS` | Leave on (the default). `off` removes `/api/token/*`, which is how the coach reads and writes. |
| `TOKEN_READS_PER_MIN` | Reads per token per minute. Default 120. The coach token counts as one token. |
| `TOKEN_WRITES_PER_HOUR` | Writes per token per hour. Default 60. |
| `SESSION_DAYS` | How long a passkey session lasts, in days. Default 90. |
| `MCP_ALLOWED_ORIGINS` | Browser `Origin` values allowed to call `/mcp`, comma-separated. Default: `ORIGIN`. A shell client sends no `Origin`. |
| `PASSWORD_LOGIN` | Leave unset. Passkeys stay the only human sign-in. |
| `CONTENT_SECURITY_POLICY` | Optional replacement for the page policy. The default matches the web image. |

`COACH_API_TOKEN` is compared in constant time and is never written to a log. Use a long random
secret, for example `openssl rand -hex 32`. Letters, digits, and `._:~+/=-` are safe in the header.

Do not put a Google login in front of this. There isn't one.

## Health

`GET /api/health` returns `{"ok":true,...}` when `/data` is writable. Railway's health check
path is `/api/health` (`railway.toml`).

## Check it locally

```bash
docker build -f railway/Dockerfile -t opengym-railway .
scripts/railway-smoke.sh
```

The script starts the image with a throwaway `/data`, checks `/api/health`, and creates a
routine with the bearer token.

## What you set by hand in Railway

- The volume mount path `/data`.
- `RP_ID` and `ORIGIN` if you use a custom domain, or if you do not want the
  `RAILWAY_PUBLIC_DOMAIN` fallback.
- `COACH_API_TOKEN` (and `COACH_UID` when more than one profile exists).
- `CLOSED_SIGNUP=1` after your own profile exists.
- `ALLOW_GUEST=0` if you do not want the guest button.

Railway sets `PORT` and `RAILWAY_PUBLIC_DOMAIN`. The image's start command needs no override.
