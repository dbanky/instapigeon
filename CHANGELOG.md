# Changelog

All notable changes to this project. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Images: `dbanky/instapigeon:<version>` on
Docker Hub and `ghcr.io/dbanky/instapigeon:<version>`.

## [Unreleased]

### Added

- Calendar of everything planned and published; carousel, Reel and Story of a post each with its own
  time and on/off switch; "Post now".
- Authenticated API to create posts, upload pictures and videos, schedule and change them.
- Publishing at the set time through the Instagram Graph API. Media is copied to the public folder
  under an unguessable name only while Instagram fetches it, and deleted after publishing.
- History of published posts (text, time, link) without their media.
- Login for the web page, API token for scripts, secrets scan (`npm run check`, pre-commit hook).
