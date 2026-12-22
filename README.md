# PiGallery2 — `v4-redesign` fork

This is a fork of [bpatrik/pigallery2](https://github.com/bpatrik/pigallery2), maintained for an online photo
gallery running next to [OpenCloud](https://opencloud.eu/) on very small VPSs (1 vCPU, 1 GB RAM, photos read
from an S3 bucket through rclone). The branch `v4-redesign` is the upstream release **4.0.0** with a small set of
commits on top: the port of the fork's [`vps-redesign` branch](https://github.com/patxixi/pigallery2/blob/vps-redesign/README.md)
(3.x) to 4.0. The 3.x production build is kept as the release
[`vps-redesign-2026.11-prod`](https://github.com/patxixi/pigallery2/releases/tag/vps-redesign-2026.11-prod) (rollback point).

For everything else (features, installation, configuration, documentation), see the
[upstream README](https://github.com/bpatrik/pigallery2#readme) and the
[upstream documentation](https://bpatrik.github.io/pigallery2/). Report the bugs of this build to this fork, not upstream:
the About page (menu ☰ → About) says that it is a modified version, and its "Copy for a bug report" names the fork.

### Changes compared to PiGallery2 4.0.0

| Area | Change |
|---|---|
| **Timeline** | A "Timeline" page: every photo, newest first, grouped by month and day, loaded month by month, with a year scrubber. It can be the start page (navbar link type `timeline`); a search filters it (`/timeline?q=…`), a face opens the timeline of the person; a photo opens at once and closing it (or back) returns to the same place, also after a reload. Server side: `/api/timeline` counts the media per day, optionally for a search. |
| **Selection** | A long press on a tile (grid or timeline; the Select button with a mouse) starts a selection mode: tap, drag across tiles, "All" (photos, videos and folders). Its bar shares the photos (originals, GPS and XMP stripped without re-encoding, through the share menu of the phone) and runs the media actions of extensions on the whole selection: new placement `placements.selection` of the 4.0 extension API (documented in `docs/development/extensions/reference.md`), one popup and one request for all; a selected folder stands for the media of its whole tree that the user may see and that match the action's `when` (at most 20,000 media per click). |
| **Lightbox** | Pull down to close, the photo following the finger (phone gesture); swipe up shares the photo (a JPEG of the preview, without metadata) instead of closing it. |
| **Back key** | In the gallery, the back key (Android, browser) goes up to the parent folder, like a file manager, also for a folder reached from the timeline, a link or after a reload; it leaves the selection mode first. |
| **Search bar** | Extensions can add their own button to the search bar, which searches the typed text their way (`context.search.addButton()` of the 4.0 client API, documented in `docs/development/extensions/reference.md`), e.g. the ✨ button of the content search below. |
| **About** | A "Modified version" card for everyone, with the links to this fork; admins also see the branch it was built from (`buildBranch` in the release's `package.json`, `PG2_BUILD_BRANCH` for a detached checkout). |
| **Albums** | The albums page answers right away with the last computed count and cover of each album, and refreshes the outdated ones in the background (one refresh at a time): after any data change it used to recompute every saved search first, tens of seconds with a few hundred albums on a small server (upstream #1202). |
| **Faces** | Better portrait of each person: the largest usable face, or the one forced in an optional `person-samples.json` of the database folder (`{"name": "dir/photo.jpg"}`). |
| **Photos** | Optional memory budget for decoding a photo (`Media.Photo.maxDecodeMemory`): on a 1 GB server, a huge panorama is not decoded instead of taking the server down. |
| **OIDC** | New setting `Users.oidc.idTokenSignedResponseAlg` to force the ID token algorithm (OpenCloud/LibreGraph Connect advertises RS256 but signs with PS256), upstream #1197. |
| **Translations** | French for all of the above. |

### Extensions used with this fork

The gallery of this fork also runs four extensions of the PiGallery2 4.0 extension API. They use the selection bar of the fork
(`placements.selection`), so they need this fork for their bulk actions. Their code is not published yet: it is kept in
the maintainer's deployment repository for now ([extensions code][extensions-code]).

| Extension | What it does for the user |
|---|---|
| **Content search** | Finds photos by what they show, typed in French, e.g. `contenu:(une tortue)` (a turtle) or `contenu:(enfants à la plage)`, alone or combined with any other search (`contenu:(plage) and person:…`), best matches first. The ✨ button of the search bar searches the typed text this way (`tortue` becomes `contenu:(tortue)`). |
| **Tags** (with favourites and albums) | Adds and removes tags on a photo or a whole selection; a star marks the favourites (album "⭐ Favoris"); the album button puts the selection into an album by its name, creating it if needed. The tags are written next to each photo in an `.xmp` file by a separate service, so they survive reindexing. |
| **Trash** | Removes photos or whole folders from the gallery at once; a separate service moves them to a trash folder of the storage, kept 30 days before they are deleted. |
| **Indexing** | Reindexes the folders that the server's own scripts changed (new photos, corrected dates), without stopping the gallery. |

**Content search and the official "Smart search" extension.** PiGallery2 4.0 has an official AI search extension, *Smart search*, made for its
Debian Docker image. The content search of this fork instead asks a small search service that runs on the same server, next to a native
installation: CLIP ViT-B/32 (ONNX, int8) on the gallery's 320 px thumbnails, French queries translated offline to English first,
under a 420 MB memory limit on one CPU. No photo and no query leaves the server. The extension replaces the term with the paths that the service
found (`SearchManager.prepareQuery`), so it works in albums and sharings too, and ranks the search page by relevance.

<!-- the one link to change when the extensions are published -->
[extensions-code]: #extensions-used-with-this-fork

---

# PiGallery2
![GitHub package.json version](https://img.shields.io/github/package-json/v/bpatrik/pigallery2)
[![Coverage Status](https://coveralls.io/repos/github/bpatrik/pigallery2/badge.svg?branch=master)](https://coveralls.io/github/bpatrik/pigallery2?branch=master)
[![CI](https://github.com/bpatrik/pigallery2/actions/workflows/ci.yml/badge.svg)](https://github.com/bpatrik/pigallery2/actions)
[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/bpatrik)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support-ff5e5b?logo=kofi&logoColor=white)](https://ko-fi.com/pigallery2)

A fast, directory-first, self-hosted photo gallery, built for low-resource servers like the Raspberry Pi.
Point it at your photo folder and browse it as it is: PiGallery2 never modifies your photos.

[Documentation](https://bpatrik.github.io/pigallery2/) ·
[Live demo](https://pigallery2.onrender.com/) (the demo server sleeps when idle, so the first load may take up to 60 seconds)

![PiGallery2 demo](docs/assets/demo.gif)

## 🚀 Key features

- **⚡ Fast**: optimized for low-end hardware.
- **✔️ Simple**: point it to your photos and you are ready.
- **📁 Directory-first**: shows your folder structure as it is.
- **🔒 Read-only**: your photos are never modified.
  - Optional uploads (off by default) only add new files, never overwrite.

Map, search, sharing, albums, faces, uploads and more: see the [full feature list](https://bpatrik.github.io/pigallery2/features).

## 🏁 Getting started

Docker is the supported way to run PiGallery2 (`amd64` and `arm64v8` images):

```bash
docker run -d -p 80:80 \
  -v <config folder>:/app/data/config \
  -v <db folder>:/app/data/db \
  -v <photos folder>:/app/data/images:ro \
  -v <temp folder>:/app/data/tmp \
  bpatrik/pigallery2:latest
```

Then open `http://localhost`, log in with `admin` / `admin` and change the password in the settings.

PiGallery2 does not rate limit requests itself, so put a reverse proxy in front of it before you expose it to the internet.
The [Docker guide](https://bpatrik.github.io/pigallery2/setup/docker) has a docker-compose setup with nginx and HTTPS.
A [native install](https://bpatrik.github.io/pigallery2/setup/direct-install) is possible, but not supported.

## 📖 Documentation

- [Features](https://bpatrik.github.io/pigallery2/features)
- [FAQ](https://bpatrik.github.io/pigallery2/faq)
- [Configuration](https://bpatrik.github.io/pigallery2/user-guide/configuration)
- [User rights](https://bpatrik.github.io/pigallery2/user-guide/user-rights)

## 📱 Apps & 3rd party tools

- **Install it as an app**: PiGallery2 is a PWA, so you can install it on your phone as it is (browser menu -> *Add to Home screen*).
- **[Extensions](extension/REPOSITORY.md)**: community extensions that you can install from the settings page.
- **[Native Android app](https://github.com/dasmaetthes/pigallery2_android)**: a community-made Android (and Android TV) client.

3rd party tools are not maintained by me, and I take no responsibility for them. [More details](https://bpatrik.github.io/pigallery2/third-party).

## 🤝 Contributing

Bug fixes are welcome. I mostly merge bug fixes: to keep the app simple, a new feature should be a setting,
a theme or an [extension](https://bpatrik.github.io/pigallery2/development/extensions) when possible.
Please read the [contribution guide](https://bpatrik.github.io/pigallery2/development/contributing) before you start.
Using an AI coding agent? See [AGENTS.md](AGENTS.md).

## ❤️ Support

PiGallery2 is free, and I build it alone in my free time, which, since my daughter was born, mostly means nap time 👶.
WebStorm and AI coding agents help me make the most of those short windows.

If PiGallery2 makes your photos a bit nicer to browse, consider ❤️ [sponsoring me on GitHub](https://github.com/sponsors/bpatrik)
or ☕ [buying me a coffee on Ko-fi](https://ko-fi.com/pigallery2).
A coffee is plenty, and pizza or a date night with my wife is even better 🍕.

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=bpatrik/pigallery2&type=date&legend=top-left)](https://www.star-history.com/#bpatrik/pigallery2&type=date&legend=top-left)

## License

[MIT](LICENSE)
