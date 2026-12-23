# <img src="https://raw.githubusercontent.com/dbanky/instapigeon/main/src/web/static/logo.svg" alt="" width="40" height="40" align="absmiddle"> Instapigeon

[![Docker Hub](https://img.shields.io/docker/v/dbanky/instapigeon?sort=semver&label=Docker%20Hub)](https://hub.docker.com/r/dbanky/instapigeon)
[![Image size](https://img.shields.io/docker/image-size/dbanky/instapigeon?sort=semver)](https://hub.docker.com/r/dbanky/instapigeon/tags)
[![Platforms](https://img.shields.io/badge/platforms-amd64%20%7C%20arm64-blue)](https://hub.docker.com/r/dbanky/instapigeon/tags)

**Upload your posts once. They go out to Instagram on the day and at the time you chose — from your
own NAS, with no third-party service in between.**

The Instagram API can publish, but it cannot schedule, and it only takes pictures and videos from a
public internet address. This service fills both gaps and runs as **one small Docker container**:

- A **calendar** shows what goes out when: carousel, Reel and Story, each with its own time.
- Each of the three can be **moved, switched off, or posted right now**.
- An **authenticated API** takes the pictures, the video and the caption from your own scripts.
- At the set time the service copies the files into **your public web folder** under a random name,
  lets Instagram fetch them, publishes, and **removes them again**.
- Published posts stay in the **history** with their text and Instagram link. Their pictures and
  videos are deleted.

![The calendar](docs/calendar.png)

```mermaid
flowchart LR
  you["you · your scripts"] -- "upload, schedule<br>HTTP :8787" --> svc
  subgraph nas ["your NAS"]
    svc["instapigeon"] -- "copies media, only while publishing" --> pub["public web folder"]
    svc --- data[("/data<br>config.json · plan · history · waiting media")]
  end
  svc -- "publish at the set time" --> ig["Instagram Graph API"]
  ig -- "fetches the media" --> pub
```

## Contents

- [Requirements](#requirements) · [Setup in four steps](#setup-in-four-steps) · [Updating](#updating)
- [Using it](#using-it) · [Settings](#settings) · [Security](#security)
- [API](#api) · [Troubleshooting](#troubleshooting) · [Development](#development) · [License](#license)

## Requirements

- An **Instagram professional account** (Creator or Business) and an **access token** for it with
  the `instagram_content_publish` permission, from your own app at
  [developers.facebook.com](https://developers.facebook.com/). A token that does not expire (a system
  user token) saves you from renewing it.
- A **folder that the internet can read**, for example Synology Web Station or any web server you
  already run. Instagram downloads each picture and video from there. Directory listing should be
  off.
- Docker, for example Synology **Container Manager**.

## Setup in four steps

### 1. Note the account's token and id

You need two values: the access token, and the numeric id of the Instagram account (17 digits,
shown next to the account in the Meta app dashboard). Treat the token like a password.

### 2. Choose the public folder

Pick or create a folder that your web server serves, e.g. `/volume1/web/instagram`, reachable as
`https://media.example.com/instagram`. The service only ever creates and deletes its own
sub-folders there (`instapigeon-…`); it touches nothing else.

### 3. Run the container

Make a folder for the service, e.g. `/volume1/docker/instapigeon`, with a folder `data` in it. Put
your settings in `data/config.json`:

```json
{
  "webUsername": "admin",
  "webPassword": "choose-a-password",
  "apiToken": "a-long-random-token-for-scripts",
  "instagramToken": "your-access-token",
  "instagramUserId": "your-numeric-account-id",
  "publicBaseUrl": "https://media.example.com/instagram",
  "timeZone": "Europe/London"
}
```

Keep every value in quotes, the account id too. If the file is missing, the first start creates one with
empty placeholders, each with an example in a comment above it. If a required setting is missing
from your file, the start adds its placeholder and example at the end and leaves the rest of the file
as it is. Lines starting with `//` are comments.

Then start the container, mounting the two folders as `/data` and `/instagram`. With Compose (in
Synology Container Manager: *Project → Create*), use
[`examples/docker-compose.yml`](examples/docker-compose.yml). Or with one command:

```sh
docker run -d --name instapigeon --restart unless-stopped \
  -p 8787:8787 \
  -v /volume1/docker/instapigeon/data:/data \
  -v /volume1/web/instagram:/instagram \
  dbanky/instapigeon:latest
```

### 4. Open the page

Go to `http://<nas>:8787` and sign in (user `admin`, your `webPassword`). The two pills at the top
tell you whether Instagram accepted the token and whether the public folder can be reached. Both
green: add your first post.

## Updating

Pull the new image and recreate the container. Settings, plan and history live in `/data` and are kept.

**From 0.1.0 to 0.1.1:** mount the public folder as `/instagram` instead of `/public`, and move the
settings to `data/config.json`. Environment variables still work.

## Using it

**Add a post.** *New post* → title (only for you), pictures and/or one video, caption, optionally the
first day. JPEG pictures become the carousel in name order (`01.jpg`, `02.jpg`, …; one picture is
posted as a single photo). A video becomes the Reel and, the same day, the Story. Without a date the
post takes the next free day at your usual time, and the Reel follows one day later — both are
settings.

**Change it.** Click any entry on the calendar. Every part has its own switch, date and time, and a
*Post now* button.

![A post](docs/post.png)

**What the colours mean.** Blue is planned, green is published, red needs you. A struck-through entry
is switched off.

**Rules the service follows**

- A Story is switched off for videos longer than 60 seconds, because Instagram refuses them.
- A part that fails is **not retried by itself**: it turns red with Instagram's reason, and stays
  until you give it a new time or press *Post now*. Nothing is ever posted twice behind your back.
- A part that is more than 12 hours late (the NAS was off) is marked *missed* instead of being
  posted at an odd hour.
- When every switched-on part of a post is published, its pictures and video are deleted. The text,
  the times and the links stay in the history.

## Settings

Settings are read from `/data/config.json` when the service starts; restart the container after a
change. Secrets are never logged and never shown on the page.

| In `config.json` | Required | Default | Meaning |
| --- | --- | --- | --- |
| `webPassword` | yes | | Password for the web page, at least 8 characters. |
| `webUsername` | | `admin` | User name for the web page. |
| `apiToken` | | | Token for scripts (`Authorization: Bearer …`), at least 16 characters. Without it, scripts use the web login as HTTP Basic. |
| `instagramToken` | yes | | Access token of the Instagram account. |
| `instagramUserId` | yes | | Numeric id of the Instagram account, in quotes. |
| `publicBaseUrl` | yes | | Internet address of the folder mounted at `/instagram`. |
| `timeZone` | | `UTC` | Time zone of the calendar, e.g. `Europe/Budapest`. |
| `lateLimitHours` | | `12` | How late a part may still be posted. |
| `maxUploadMb` | | `1024` | Largest file that can be uploaded. |
| `instagramApiBase` | | by token | Tokens starting with `IG` use `graph.instagram.com`, all others `graph.facebook.com`. Set this only to override. |

Each of them can also be an environment variable, which then wins over the file: `WEB_PASSWORD`,
`WEB_USERNAME`, `API_TOKEN`, `INSTAGRAM_TOKEN`, `INSTAGRAM_USER_ID`, `PUBLIC_BASE_URL`, `TZ`,
`LATE_LIMIT_HOURS`, `MAX_UPLOAD_MB`, `INSTAGRAM_API_BASE`. Only as environment variables: `PORT`
(`8787`), `DATA_DIR` (`/data`) and `PUBLIC_DIR` (`/instagram`).

The usual posting time and the Reel's distance from the carousel are set on the page (*Settings*).

## Security

- **Everything needs a login**, the page and the API. Eight wrong passwords from one address lock
  that address out for ten minutes.
- The service speaks plain HTTP. Keep port 8787 inside your network, or put it behind your reverse
  proxy with HTTPS (Synology: *Control Panel → Login Portal → Reverse Proxy*). **Do not forward the
  port to the internet as it is.**
- Only the *public folder* has to be reachable from the internet, not this service.
- Media sits in the public folder only during publishing, in a folder with a random 128-bit name.
  Leftovers from a crash are removed at the next start.
- The Instagram token is only ever sent to Instagram. It is stripped from error messages and logs.
- `config.json` holds your credentials in plain text. Keep the data folder private, never inside the
  public folder, and out of version control and backups you share.

## API

Everything the page does, scripts can do. The short version:

```sh
export SCHEDULER_URL=http://nas.local:8787 SCHEDULER_TOKEN=…   # apiToken from config.json
./examples/upload.sh "Title" caption.txt folder-with-files 2027-01-15
```

| | |
| --- | --- |
| `POST /api/posts` | create a post (`title`, `caption`, `alt`) |
| `PUT /api/posts/:id/files/:name` | upload one picture or video (the file is the request body) |
| `POST /api/posts/:id/schedule` | put it on the calendar (`date`, or a time per part) |
| `PATCH /api/posts/:id` | change text, times, switches |
| `POST /api/posts/:id/:part/publish` | post one part now |
| `GET /api/posts` · `GET /api/posts/:id` · `DELETE /api/posts/:id` | read, remove |
| `GET /api/status` · `PUT /api/settings` · `GET /healthz` | state, defaults, health |

Details and examples: [docs/api.md](docs/api.md).

## Troubleshooting

- **"Cannot start: …"** in the container's log — the message names the setting to fix in
  `config.json`.
- **"Instagram not connected"** — hover the pill for Instagram's answer. Usually the token is
  wrong or expired, or `instagramUserId` belongs to another account.
- **"Public folder problem"** — the service wrote a test file to `/instagram` and could not read it back
  from `publicBaseUrl`. Check the volume mount, the address, and the folder's permissions. A grey
  pill means the service itself cannot reach that address (common behind a home router); Instagram
  still may. Publish one post to find out.
- **A part failed with "Media could not be fetched"** — Instagram could not download the file. Open
  `publicBaseUrl` from a phone on mobile data to see whether the folder is really public.
- **The times are off by hours** — set `timeZone`.
- **Pictures are refused** — Instagram takes JPEG only, with an aspect ratio between 4:5 and 1.91:1.

## Development

Node.js 24, no dependencies.

```sh
npm test            # unit and API tests
npm run check       # syntax check + secrets scan
git config core.hooksPath .githooks   # run the secrets scan before every commit
DATA_DIR=./data PUBLIC_DIR=./public npm start   # settings in ./data/config.json
```

`scripts/check-secrets.mjs` refuses access tokens, private keys, `config.json` and `.env` files, and media in the
repository; CI runs it on every build. [Changelog](CHANGELOG.md).

## License

Instapigeon is **free for non-commercial use** under the
[PolyForm Noncommercial License 1.0.0](LICENSE): personal use, hobby projects, study, charities and
public institutions.

**Commercial use needs a commercial licence.** That includes running it for a business, for clients,
or for an account you earn money with, and offering it as a hosted service. To get one, open an issue
on [GitHub](https://github.com/dbanky/instapigeon/issues) or contact
[@dbanky](https://github.com/dbanky).

Contributions are welcome only together with the right for the author to relicense them; please ask
before sending a pull request.
