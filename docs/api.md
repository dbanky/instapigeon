# API

Base address: `http://<host>:8787`. Every call except `/healthz` needs a login, one of:

- `Authorization: Bearer <apiToken>` — for scripts
- HTTP Basic with the web user name and password
- the session cookie of the web page

Bodies and answers are JSON, except file uploads. Errors look like `{"error": "what went wrong"}`
with status 400 (bad request), 401 (no login), 404, 409, 413 (file too large), 429 (too many wrong
passwords) or 502 (Instagram refused a search). Times are local wall-clock times in the service's time zone (`timeZone`), written
`2027-01-15T18:00`.

## A post

```json
{
  "id": "621277e3e342",
  "title": "Autumn menu",
  "caption": "The text under the post …",
  "location": { "id": "110774245616525", "name": "Old Lighthouse" },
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

`location` is the place the post is tagged with, or `null`. It can be set only here, through the
API; the web page shows it. Its `id` is what Instagram knows the place by (the id of a Facebook Page
that has an address); `name` is only what the page shows. It goes on the photo, the carousel and the Reel. **A Story gets none**: Instagram's
API takes no location on Stories. A published part carries the `location` it went out with. If
Instagram refuses the place, the part is published without it and carries a `warning` that says so.

## Calls

### `POST /api/posts` → 201

```json
{ "title": "Autumn menu", "caption": "…", "alt": { "01.jpg": "Description of the picture" },
  "location": { "id": "110774245616525", "name": "Old Lighthouse" } }
```

All fields are optional. `alt` gives pictures their alternative text by file name. `location` needs
only the `id`; a bare id (`"location": "110774245616525"`) works too.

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

Any of `title`, `caption`, `location`, and per part `{ "when": …, "enabled": … }`:

```json
{ "reel": { "when": "2027-01-18T18:00" }, "story": { "enabled": false },
  "location": { "id": "110774245616525", "name": "Old Lighthouse" } }
```

A new time puts a failed part back on the plan. Published parts cannot change; the caption cannot
change once a part is published. The location can change until the whole post is published, and
applies to the parts that are still to come; `"location": null` removes it.

### `GET /api/locations?q=Old+Lighthouse` → `{ "locations": [ … ] }`

Places to tag a post with, by name: Instagram's own search (the Pages Search API), reduced to the
Pages that have an address, because Instagram accepts no others.

```json
{ "locations": [{ "id": "110774245616525", "name": "Old Lighthouse", "where": "Harbour Town, Norway",
                  "link": "https://www.facebook.com/…", "verified": true }] }
```

If Instagram refuses the search, the answer is 502 with its reason. **That is the usual case**:
Meta answers `Authorization Error` unless the app behind the access token has the feature *Page
Public Metadata Access* (App Review and business verification). A Facebook user token of an app
without the feature is refused as well. An id you already know works without the search.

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
