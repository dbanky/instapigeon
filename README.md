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
- **No configuration files to write**: it starts as it is, and everything is set on the page.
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

Make a folder for the service, e.g. `/volume1/docker/instapigeon`, with a folder `data` in it, and
start the container with two folders mounted: the data folder as `/data`, and the public folder as
`/public`. With Compose (in Synology Container Manager: *Project → Create*), use
[`examples/docker-compose.yml`](examples/docker-compose.yml). Or with one command:

```sh
docker run -d --name instapigeon --restart unless-stopped \
  -p 8787:8787 \
  -v /volume1/docker/instapigeon/data:/data \
  -v /volume1/web/instagram:/public \
  dbanky/instapigeon:latest
```

It needs no settings to start.

### 4. Open the page and finish the setup

Go to `http://<nas>:8787` and sign in with **admin** / **admin**. The page lists what is still
missing; *Open settings* takes you there:

- **your own password** (and user name, if you like) — do this first
- the **access token** and **account id** of the Instagram account
- the **internet address** of the public folder
- your **time zone**

![The first start](docs/setup.png)

Saving works at once, without a restart. The two pills at the top turn green when Instagram accepts
the token and the public folder can be reached. Then add your first post.

## Updating

Pull the new image and recreate the container. Settings, plan and history live in `/data` and are kept.

## Using it

**Add a post.** *New post* → title (only for you), pictures and/or videos, caption, optionally the
first day. JPEG pictures become the carousel in name order (`01.jpg`, `02.jpg`, …; one picture is
posted as a single photo). A video becomes the Reel and, at the same time, the Story. Without a date the
post takes the next free day at your usual time, and the Reel follows two hours later — both are
settings.

**A Story with its own video.** Choose two videos, and one is the Reel and the other the Story: a
full Reel of any length, and a shorter cut (60 seconds at most) for the Story. The dialog shows the
first frame of each with the word *Reel* or *Story*, its length, and a field to change which is
which. A file whose name starts with `story` is taken as the Story video; scripts can also say it
with the upload (`?role=story`, see [docs/api.md](docs/api.md)).

- One video: it is the Reel and the Story, as always.
- Two videos: the Reel video is the Reel, the Story video is the Story.
- A Story video alone: a Story and no Reel. A Story video is never posted as a Reel.

**Change it.** Click any entry on the calendar. Every part has its own switch, date and time, and a
*Post now* button. Each video is shown with what it is posted as, and can be replaced, removed, or
given the other role, until the first part of the post is published.

**Who changed it.** The post dialog says under its heading when the post was last changed, and
whether that was *through the API* (a script) or *on this page*. The calendar says the same in the
tooltip of an entry, and the list on a phone with a small sign. Publishing is not a change. In the API: `modifiedAt` and `modifiedVia`.

**Location.** A post can be tagged with a place, **through the API only**: send `location` (the
id Instagram knows the place by, and a name for the page) when the post is created or with a later
`PATCH`; see [docs/api.md](docs/api.md). The page shows the location of a post in its dialog, and
which parts went out with it. The photo, the carousel and the Reel are tagged; a Story is not,
because Instagram takes no location on Stories that are posted through its API.

Why not on the page: a place has to be given by its id, and finding the id by name needs Meta's
*Pages Search*, which Meta opens only to apps with the feature *Page Public Metadata Access* (App
Review and business verification). The token that posts is normally refused (`Authorization
Error`), and so is a Facebook user token of an app without that feature (tried in December 2026).
A script that already knows the ids is not affected.

![A post](docs/post.png)

**What the colours mean.** Blue is planned, green is published, red needs you. A struck-through entry
is switched off.

**Rules the service follows**

- A Story is switched off when its video is longer than 60 seconds, because Instagram refuses
  them. That is the Story video if the post has one, otherwise the Reel video: a long Reel with a
  short Story video goes out as both.
- A location that Instagram does not accept never stops a post: it goes out without the location,
  and the post says so.
- A part that fails is **not retried by itself**: it turns red with Instagram's reason, and stays
  until you give it a new time or press *Post now*. Nothing is ever posted twice behind your back.
- A part that is more than 12 hours late (the NAS was off) is marked *missed* instead of being
  posted at an odd hour.
- When every switched-on part of a post is published, its pictures and video are deleted. The text,
  the times and the links stay in the history.

## Settings

Everything is set on the page, under *Settings*, and takes effect at once. The settings are kept in
`/data/config.json`, which the service creates at the first start, with a comment and an example
above every line. You can also edit that file by hand and restart the container; lines starting with
`//` are comments. A setting that is wrong never stops the service: it is ignored, and the page and
the log say which one.

| In `config.json` | Default | Meaning |
| --- | --- | --- |
| `webUsername` | `admin` | User name for the web page. |
| `webPasswordHash` | | The password, as a salted hash. Written by the service. Without it the default password `admin` is in force. |
| `webPassword` | | Only to set a password by hand: type it here and restart; the service replaces it by its hash and empties the line. |
| `apiToken` | | Token for scripts (`Authorization: Bearer …`), at least 16 characters. Without it, scripts use the web login as HTTP Basic. |
| `instagramToken` | | Access token of the Instagram account. |
| `instagramUserId` | | Numeric id of the Instagram account, in quotes. |
| `publicBaseUrl` | | Internet address of the folder mounted at `/public`. |
| `timeZone` | container's | Time zone of the calendar, e.g. `Europe/Budapest`. |
| `lateLimitHours` | `12` | How late a part may still be posted. File only. |
| `maxUploadMb` | `1024` | Largest file that can be uploaded. File only. |
| `checkForUpdates` | `true` | The page says at the bottom whether a newer version is out; for that the service asks GitHub a few times a day. `false` turns it off. File only. |
| `instagramApiBase` | by token | Tokens starting with `IG` use `graph.instagram.com`, all others `graph.facebook.com`. File only. |

**Forgot the password?** Delete the `webPasswordHash` line from `config.json` and restart: the
default login is back. Or type a new password into `webPassword`.

Each setting can also be an environment variable, which then wins over the file and cannot be changed
on the page: `WEB_USERNAME`, `WEB_PASSWORD`, `API_TOKEN`, `INSTAGRAM_TOKEN`, `INSTAGRAM_USER_ID`,
`PUBLIC_BASE_URL`, `TZ`, `LATE_LIMIT_HOURS`, `MAX_UPLOAD_MB`, `INSTAGRAM_API_BASE`, `CHECK_FOR_UPDATES`. Only as
environment variables: `PORT` (`8787`), `DATA_DIR` (`/data`) and `PUBLIC_DIR` (`/public`).

The usual posting time, and how many hours after its carousel a Reel follows (2 by default), are set
on the page (*Settings*) too.

## Security

- **Everything needs a login**, the page and the API. Eight wrong passwords from one address lock
  that address out for ten minutes.
- **Change the default login first.** A new installation accepts `admin` / `admin` until you choose
  your own password; the page reminds you until you do.
- **The password is never stored.** `config.json` holds only its scrypt hash with a random salt, so
  it cannot be read back from the file. Changing it signs out every other browser.
- The Instagram token and the API token are never sent back to the page once saved.
- The service speaks plain HTTP. Keep port 8787 inside your network, or put it behind your reverse
  proxy with HTTPS (Synology: *Control Panel → Login Portal → Reverse Proxy*). **Do not forward the
  port to the internet as it is.**
- Only the *public folder* has to be reachable from the internet, not this service.
- Media sits in the public folder only during publishing, in a folder with a random 128-bit name.
  Leftovers from a crash are removed at the next start.
- The Instagram token is only ever sent to Instagram. It is stripped from error messages and logs.
- `config.json` holds the Instagram token and the API token in plain text (the service has to send
  them). Keep the data folder private, never inside the
  public folder, and out of version control and backups you share.

## API

Everything the page does, scripts can do. The short version:

```sh
export SCHEDULER_URL=http://nas.local:8787 SCHEDULER_TOKEN=…   # apiToken from config.json
./examples/upload.sh "Title" caption.txt folder-with-files 2027-01-15
```

| | |
| --- | --- |
| `POST /api/posts` | create a post (`title`, `caption`, `alt`, `location`) |
| `PUT /api/posts/:id/files/:name` | upload one picture or video (the file is the request body); `?role=story` makes a video the Story video |
| `PATCH` · `DELETE /api/posts/:id/files/:name` | change what a video is (`role`), remove a file |
| `POST /api/posts/:id/schedule` | put it on the calendar (`date`, or a time per part) |
| `PATCH /api/posts/:id` | change text, location, times, switches |
| `GET /api/locations?q=…` | find the id of a place by its name |
| `POST /api/posts/:id/:part/publish` | post one part now |
| `GET /api/posts` · `GET /api/posts/:id` · `DELETE /api/posts/:id` | read, remove |
| `GET /api/status` · `PUT /api/settings` · `PUT /api/config` · `GET /healthz` | state, posting defaults, connection settings and login, health |

Details and examples: [docs/api.md](docs/api.md).

## Troubleshooting

- **"Finish the setup" stays on the page** — it lists what is missing; a line starting with
  *Unknown setting* or naming a setting points to a mistake in `config.json`.
- **"Instagram not connected"** — hover the pill for Instagram's answer. Usually the token is
  wrong or expired, or `instagramUserId` belongs to another account.
- **"Public folder problem"** — the service wrote a test file to `/public` and could not read it back
  from `publicBaseUrl`. Check the volume mount, the address, and the folder's permissions. A grey
  pill means the service itself cannot reach that address (common behind a home router); Instagram
  still may. Publish one post to find out.
- **A part failed with "Media could not be fetched"** — Instagram could not download the file. Open
  `publicBaseUrl` from a phone on mobile data to see whether the folder is really public.
- **`GET /api/locations` answers 502 with "Authorization Error"** — the search is Meta's Pages
  Search, and Meta gives it only to apps with the feature *Page Public Metadata Access* (app
  dashboard → App Review → Permissions and Features). Without it, send the location id itself.
- **A post went out without its location** — Instagram refused the place; the reason is on the
  post. Only Pages with an address count as places. Choose another one for the next posts.
- **The times are off by hours** — set `timeZone`.
- **Pictures are refused** — Instagram takes JPEG only, with an aspect ratio between 4:5 and 1.91:1.

## Development

Node.js 24, no dependencies.

```sh
npm test            # unit and API tests
npm run check       # syntax check + secrets scan
git config core.hooksPath .githooks   # run the secrets scan before every commit
DATA_DIR=./data PUBLIC_DIR=./public npm start   # then open http://localhost:8787, admin / admin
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
