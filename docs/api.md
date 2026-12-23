# API

Base address: `http://<host>:8787`. Every call except `/healthz` needs a login, one of:

- `Authorization: Bearer <apiToken>` — for scripts
- HTTP Basic with the web user name and password
- the session cookie of the web page

Bodies and answers are JSON, except file uploads. Errors look like `{"error": "what went wrong"}`
with status 400 (bad request), 401 (no login), 404, 409, 413 (file too large) or 429 (too many wrong
passwords). Times are local wall-clock times in the service's time zone (`timeZone`), written
`2027-01-15T18:00`.

## A post

```json
{
  "id": "621277e3e342",
  "title": "Eiffel Tower radio",
  "caption": "The text under the post …",
  "state": "scheduled",
  "files": [{ "name": "01.jpg", "type": "image", "size": 412345, "alt": "…" },
            { "name": "reel.mp4", "type": "video", "size": 28123456, "alt": "", "seconds": 55.5 }],
  "parts": [
    { "kind": "carousel", "enabled": true, "when": "2027-01-15T18:00", "status": "scheduled", "files": 8 },
    { "kind": "reel",     "enabled": true, "when": "2027-01-16T18:00", "status": "scheduled", "files": 1 },
    { "kind": "story",    "enabled": true, "when": "2027-01-16T18:00", "status": "scheduled", "files": 1 }
  ]
}
```

`state` is `draft` (being uploaded), `scheduled`, or `done` (in the history; `files` is then empty).
A part's `status` is `scheduled`, `publishing`, `published` (with `publishedAt` and `link`) or
`failed` (with `error`).

## Calls

### `POST /api/posts` → 201

```json
{ "title": "Eiffel Tower radio", "caption": "…", "alt": { "01.jpg": "Description of the picture" } }
```

All fields are optional. `alt` gives pictures their alternative text by file name.

### `PUT /api/posts/:id/files/:name` → 201

The request body is the file itself. Names: letters, digits, `.`, `_`, `-`, ending in `.jpg`,
`.jpeg`, `.mp4` or `.mov`. Pictures are ordered by name. Uploading a name again replaces the file.

```sh
curl -H "Authorization: Bearer $SCHEDULER_TOKEN" -X PUT --data-binary @01.jpg \
  "$SCHEDULER_URL/api/posts/$id/files/01.jpg"
```

`GET` on the same address returns the file (until the post is published).

### `POST /api/posts/:id/schedule` → the post

```json
{}
```
takes the next free day at the usual time; the Reel and Story follow the configured hours after the carousel (2 by default).

```json
{ "date": "2027-01-15" }
```
starts on that day.

```json
{ "carousel": { "when": "2027-01-15T18:00" },
  "reel":     { "when": "2027-01-17T09:30" },
  "story":    { "enabled": false } }
```
sets parts one by one. Pictures make the `carousel`; a video makes `reel` and `story`. A post without
a video gets a picture Story only with `"story": { "enabled": true }`. The Story is off by default
when the video is longer than 60 seconds.

### `PATCH /api/posts/:id` → the post

Any of `title`, `caption`, and per part `{ "when": …, "enabled": … }`:

```json
{ "reel": { "when": "2027-01-18T18:00" }, "story": { "enabled": false } }
```

A new time puts a failed part back on the plan. Published parts cannot change; the caption cannot
change once a part is published.

### `POST /api/posts/:id/(carousel|reel|story)/publish` → 202

Publishes that part now, whatever its time or switch. The answer comes at once; read the post again
to see `published` or `failed`.

### `GET /api/posts` → `{ "posts": [ … ] }` · `GET /api/posts/:id` · `DELETE /api/posts/:id` → 204

Deleting removes the post and its stored media. Nothing is removed from Instagram.

### `GET /api/activity`

What the service is doing while it publishes, step by step: `{ "busy": true, "last": 14, "lines":
[{ "n": 14, "at": "…", "level": "info", "text": "…" }] }`. With `?after=14` only newer lines come. Kept in
memory only.

### `GET /api/status`

Version, current time and time zone, whether Instagram and the public folder answer, the settings.
`?fresh=1` checks the connections again instead of using the last result.

### `PUT /api/settings`

```json
{ "time": "18:00", "reelOffsetHours": 2 }
```

### `PUT /api/config`

The connection settings and the login, as on the Settings page. Send only what changes; an empty
text removes a setting.

```json
{ "instagramToken": "…", "instagramUserId": "17841400000000000",
  "publicBaseUrl": "https://media.example.com/instagram", "timeZone": "Europe/Budapest",
  "apiToken": "a-long-random-token" }
```

Changing the login needs the current password:

```json
{ "webUsername": "me", "newPassword": "at least 8 characters", "currentPassword": "…" }
```

The answer sets a new session cookie, because a changed login ends all other sessions. Secrets are
never returned by any call; `GET /api/status` only says whether they are set (`setup`, `config`).

### `GET /api/signin`

`{"defaultLogin": true}` while the default login (`admin` / `admin`) is still in force. No login needed.

### `GET /healthz`

`{"ok":true}` without a login, for Docker's health check.
