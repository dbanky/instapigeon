# Changelog

All notable changes to this project. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Images: `dbanky/instapigeon:<version>` on
Docker Hub and `ghcr.io/dbanky/instapigeon:<version>`.

## [Unreleased]

## [0.7.1] - 2026-12-29

### Changed

- In the post dialog, how a post was last changed (*through the API*, *on this page*) is no longer
  written in bold. It is one quiet line again, like the time before it.

## [0.7.0] - 2026-12-29

### Added

- **A post says when it was last changed, and how.** The post dialog shows it under its heading:
  *Last changed 2026-12-29 21:25 (2 hours ago) · through the API*, or *· on this page*. On the
  calendar the same is in the tooltip of every entry, and the list on a phone marks each entry with
  a small sign for *API* or *page*, explained under the list.
- In the API: `modifiedAt` and `modifiedVia` (`"api"` or `"web"`) on every post. A call with the
  session cookie of the page counts as `web`; a call with the API token, or with the login as HTTP
  Basic, counts as `api`. Every call that changes the post is noted: creating it, files (uploaded,
  replaced, removed, given another role), scheduling, title, caption, location, times, switches,
  and *Post now*. A call that changes nothing, or that is refused, is not.
- What the service does by itself is not a change: publishing a part, marking one failed or missed,
  and moving a post to the history leave the note as it was.
- Posts stored by earlier versions need nothing: both fields are `null` and the page says nothing
  about them until the post is changed.

## [0.6.0] - 2026-12-29

### Added

- **A Story can have its own video.** A post takes two videos: the Reel video, of any length, and
  a Story video, a different cut of 60 seconds at most. The Reel is made of the first, the Story of
  the second. A post with one video works as before: that video is the Reel and the Story.
- Which video is which is its role. A file whose name starts with `story` is the Story video;
  `?role=story` or `?role=reel` on the upload says it for any name. In the API: `role` on every
  video in `files`, `video` on the `reel` and `story` parts, `PATCH /api/posts/:id/files/:name`
  to change the role, `DELETE /api/posts/:id/files/:name` to remove a file, and `?replace=1` on an
  upload to put a video in the place of the one that has its role.
- **The page shows each video with what it is posted as.** The post dialog and *New post* show the
  first frame of every video (it plays, too) with the word *Reel* or *Story*, its length and size.
  One video alone says that it is posted as both. A video can be replaced, removed, or given the
  other role in the post dialog, and a Story or Reel video can be added later.
- A Story video alone is a Story and nothing else: the post gets no Reel. A Story video is never
  posted as a Reel, also not when the Reel video is removed.

### Changed

- The 60-second limit of a Story looks at the video the Story really shows. A Reel of 66 seconds
  with a Story video of 58 seconds goes out as both. A Story that was off because the only video
  was too long is switched on when a short enough Story video is added.
- A second video with a role that is taken is refused with a message that says what to do. Before,
  a second video was stored and never posted.
- Files uploaded to a post that is already scheduled now reach its parts: a picture joins the
  carousel, a video its part. Each part keeps its time and switch.
- Posts stored by earlier versions need nothing: their video has no role and stays the Reel video,
  whatever its name, so it is posted as the Reel and the Story as it was planned.

## [0.5.1] - 2026-12-28

### Fixed

- **The date picker goes away when it should.** It stayed open after a day was chosen. It is now
  the page's own small calendar, the same in every browser: it closes when a day is chosen, on
  Escape (without closing the dialog behind it), on a click or tap anywhere else, when the focus
  leaves the field, and when the dialog scrolls. Days that are over cannot be chosen; the arrow
  keys walk the days, Page Up and Page Down turn the month.

## [0.5.0] - 2026-12-28

### Changed

- **A location is set through the API only.** The Location field with its search is gone from the
  *New post* and the post dialog: the search is Meta's Pages Search, which Meta refuses to nearly
  every token (`Authorization Error` without the app feature *Page Public Metadata Access*), so
  the field could not do its work. `location` on `POST /api/posts` and `PATCH /api/posts/:id`
  works as before, and the post dialog shows the location a post has. The README and the API
  documentation say what the search needs.

## [0.4.0] - 2026-12-28

### Added

- **A post can have a location.** Search for the place by name in the *New post* or the post dialog,
  or type its location id. The photo, the carousel and the Reel are tagged with it. A Story is not:
  Instagram's API takes no location on Stories. In the API: `location` on `POST /api/posts` and
  `PATCH /api/posts/:id`, and `GET /api/locations?q=…` to find a place.
- A location that Instagram does not accept never stops a post: the part is published without it
  and shows a warning.
- Every date field has a calendar button that opens the browser's date picker.

### Fixed

- A time typed without the colon is accepted and written out: `2000` becomes `20:00`, `930`
  becomes `09:30`, `8` becomes `08:00`.
- A date typed the short way is accepted and written out as year-month-day: `20270115`,
  `2027.1.15`, `2027/01/15` and `15.1.2027` become `2027-01-15`; without a year (`0115`, `1.15`)
  it is the next such day.

## [0.3.1] - 2026-12-23

### Changed

- **The posting log is written in plain words**, without Instagram's ids and state codes. A wait is
  one line that counts up instead of a new line every few seconds, and the finished line links to
  the post on Instagram.
- The posting log stays on the page as a section that opens and closes with its heading. It opens
  by itself when a posting starts.

### Fixed

- The mark of a part that is being published now turns; it used to stand still.

## [0.3.0] - 2026-12-23

### Added

- The bottom of the page shows the version that is running, whether a newer one is out, and links
  to the project. `"checkForUpdates": false` in `config.json` turns the check off.

### Changed

- **History** is a list instead of a table: an icon says what was published, the title opens the
  post's text, and "Open" leads to Instagram.
- A published entry on the calendar keeps its carousel, Reel or Story icon; a tick at its end says
  that it is published.
- **Phones:** the header fits on two lines, buttons and calendar entries are larger, text fields no
  longer make the phone zoom in, and "Post now" sits next to the name of each part.
- The buttons of a dialog stay in sight while its content scrolls.

### Fixed

- Empty fields were outlined in red before anything was typed.

## [0.2.4] - 2026-12-23

### Fixed

- Bug fixes.

## [0.2.3] - 2026-12-23

### Changed

- **The public folder is mounted at `/public` again.** A container that still mounts it at
  `/instagram` (versions 0.1.1 to 0.2.2) keeps working without a change.

### Fixed

- Bug fixes.

## [0.2.2] - 2026-12-23

### Added

- **Live posting log.** While something is being published, its steps are shown as they happen,
  between the calendar and the history; the panel goes away a few minutes later.

### Changed

- The history is always visible, and shows the kind of post as an icon.
- The calendar is checked once a minute, at the start of the minute, instead of every 30 seconds.

### Fixed

- A date, time or switch changed in the post dialog was reset when the page refreshed itself in the
  background. Unsaved changes now stay until you save or close the dialog.
- *Check connections again* no longer empties what was typed into Settings.

## [0.2.1] - 2026-12-23

### Changed

- **The gap between a carousel and its Reel is set in hours** (`reelOffsetHours`), 2 by default; it
  was one day. A gap saved in days by an earlier version is converted. Posts already on the calendar
  keep their times.
- Dates are written `2026-12-24` and times `18:00` everywhere on the page, whatever the browser's
  language; the date and time fields are typed.
- The settings button shows a gear.

## [0.2.0] - 2026-12-23

### Changed

- **The service starts without any setting.** A new installation runs with the login `admin` /
  `admin`, shows what is still missing, and everything is set on the page under *Settings*: the
  Instagram token and account id, the public address, the time zone, the API token, and the user
  name and password. Changes take effect at once and are saved to `/data/config.json`.
- A wrong setting no longer stops the start: it is ignored and reported on the page and in the log.

### Security

- **The password is stored only as a salted scrypt hash** (`webPasswordHash`). A password typed
  into `config.json` by hand is replaced by its hash at the next start.
- Changing the login needs the current password and signs out every other browser.
- Saved tokens are never sent back to the page.

## [0.1.1] - 2026-12-23

### Changed

- **Settings are read from `/data/config.json`.** Without one, the first start creates an empty file
  to fill in; a required setting missing from the file is added as an empty placeholder, and what is
  already there is left alone. Every placeholder comes with an example in a `//` comment; comments
  are allowed in the file. Environment variables still work and win over the file.
- **The public folder is mounted at `/instagram`** instead of `/public`. Change the volume when you
  update, or set `PUBLIC_DIR=/public` to keep the old place.

### Added

- `timeZone` as a setting, next to the `TZ` environment variable.

## [0.1.0] - 2026-12-22

### Added

- Calendar of everything planned and published; carousel, Reel and Story of a post each with its own
  time and on/off switch; "Post now".
- Authenticated API to create posts, upload pictures and videos, schedule and change them.
- Publishing at the set time through the Instagram Graph API. Media is copied to the public folder
  under an unguessable name only while Instagram fetches it, and deleted after publishing.
- History of published posts (text, time, link) without their media.
- Login for the web page, API token for scripts, secrets scan (`npm run check`, pre-commit hook).
