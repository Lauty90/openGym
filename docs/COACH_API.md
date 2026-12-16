# Coach API

An external agent that can send HTTPS with a bearer token, or attach a remote MCP server, can
read one profile and change its routines. Human sign-in stays a passkey. This is not a second
account and not a Google login.

The bearer is `COACH_API_TOKEN`. Unset, `/api/coach` answers 404 and `/mcp` accepts only the
scoped tokens from Settings (`ogt_…`, [API_TOKENS.md](API_TOKENS.md)). The value is compared in
constant time and is never logged.

It is not stored, and it is not a session. Sign out everywhere, a new password, and removing
passkeys do not revoke it. To revoke it, change or delete `COACH_API_TOKEN` and redeploy. The
previous value keeps working until that deploy is the one serving requests.

It acts as one profile: `COACH_UID` if set, otherwise the only profile, otherwise the earliest.
A disabled profile is not used.

What it may do is fixed: see workouts, body weight, measurements and notes, and change the plan
(routines). It cannot sign in as you, and it cannot see photos. Logging a finished session still
needs the app, or a Settings token with Workouts at Change directly.

The tools are the MCP tools ([MCP_REMOTE.md](MCP_REMOTE.md)). REST calls those same handlers.
Both save through the API, so a phone that syncs picks up the change.

Open the app once after creating the profile, so a document exists. Until then a write answers
that the profile has not synced.

## MCP

```
https://<your host>/mcp
Authorization: Bearer <COACH_API_TOKEN>
```

Streamable HTTP, stateless: `POST /mcp` with JSON-RPC. `GET /mcp/health` is the health check and
does not need the token.

```json
{
  "mcpServers": {
    "opengym": {
      "type": "http",
      "url": "https://myapp.up.railway.app/mcp",
      "headers": { "Authorization": "Bearer <COACH_API_TOKEN>" }
    }
  }
}
```

Tools the token can call include `search_exercises`, `list_routines`, `get_routine`,
`create_routine`, `update_routine`, `delete_routine`, `list_workouts`, `get_workout`,
`estimate_1rm` and `muscle_balance`. A tool it cannot call is not listed.

On the single-service image this path is always mounted. On Compose it is the optional `mcp`
container ([MCP_REMOTE.md](MCP_REMOTE.md)); set the same `COACH_API_TOKEN` on `api` and `mcp`.

## REST

Served by the Railway front at `/api/coach`. Compose does not expose these paths (use `/mcp`
there). Every call sends:

```bash
-H "Authorization: Bearer $COACH_API_TOKEN"
-H "Content-Type: application/json"
```

`https://myapp.up.railway.app` below is your origin. A write that did not apply answers `422`
with `saved: false` and `problems`. A stale `expected_revision` answers `409`.

### Search exercises

```bash
curl -sS "https://myapp.up.railway.app/api/coach/exercises?q=bench%20press&limit=5" \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

`body_part`, `equipment` and `category` are optional filters. Use an `id` from the answer as
`exercise` when you create a routine, so a name that matches several lifts cannot land on the
wrong one.

### List routines

```bash
curl -sS https://myapp.up.railway.app/api/coach/routines \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

The answer includes `revision`. Pass it as `expected_revision` when you update or delete.

### Create a routine

```bash
curl -sS -X POST https://myapp.up.railway.app/api/coach/routines \
  -H "Authorization: Bearer $COACH_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Push",
    "weekdays": ["tuesday", "friday"],
    "note": "Leave a rep in the tank",
    "exercises": [
      {
        "exercise": "0025",
        "sets": 3,
        "reps": 8,
        "weight": 60,
        "rest_sec": 90,
        "note": "Pause on the chest"
      }
    ]
  }'
```

`exercise` is a library id or a name. `sets`, `reps`, `weight` and `rest_sec` are the plan for
that lift. `weight` is in the profile's unit (kg unless you pass `"unit": "lb"`). `dry_run: true`
previews and does not save.

### Read one routine

```bash
curl -sS https://myapp.up.railway.app/api/coach/routines/ROUTINE_ID \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

### Update a routine

```bash
curl -sS -X PATCH https://myapp.up.railway.app/api/coach/routines/ROUTINE_ID \
  -H "Authorization: Bearer $COACH_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Push day",
    "expected_revision": 4,
    "add_exercises": [{ "exercise": "0025", "sets": 3, "reps": 10, "weight": 20, "rest_sec": 60 }]
  }'
```

`PUT` is the same call. Omit a field to leave it. `exercises` replaces the list. `note: ""` clears
the routine note.

### Delete a routine

Logged workouts stay.

```bash
curl -sS -X DELETE "https://myapp.up.railway.app/api/coach/routines/ROUTINE_ID?confirm=true&expected_revision=4" \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

The same `confirm` and `expected_revision` may be a JSON body instead of the query string.

### Workouts in a date range

```bash
curl -sS "https://myapp.up.railway.app/api/coach/workouts?from=2026-10-01&to=2026-10-31" \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

`from` and `to` are `YYYY-MM-DD`. `limit` defaults to 25. One session:

```bash
curl -sS https://myapp.up.railway.app/api/coach/workouts/WORKOUT_ID \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

### Progress

Muscle balance for a date range:

```bash
curl -sS "https://myapp.up.railway.app/api/coach/progress?from=2026-10-01&to=2026-10-31" \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

Estimated 1RM and its trend for one exercise (the whole history, not the date window):

```bash
curl -sS "https://myapp.up.railway.app/api/coach/progress?exercise=0025" \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

## Who is signed in

```bash
curl -sS https://myapp.up.railway.app/api/token/me \
  -H "Authorization: Bearer $COACH_API_TOKEN"
```

`user.id` is the profile. With several profiles and no `COACH_UID`, check this before you write.
