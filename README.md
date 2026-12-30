# Yoinker

Yoinker is a self-hosted tool for downloading [TIDAL API](https://tidal-music.github.io/tidal-api-reference/) audio from **TIDAL** using the [HIFI API](https://github.com/uimaxbai/hifi-api).
It is intended to be used alongside self-hosted music servers such as **Navidrome**.


## Overview

- Audio downloads are handled via **hifi-api**
- Some metadata (e.g. album artist) is retrieved directly from **TIDAL**
- Downloads are processed through a queue, which continues after a restart
- Downloads wait when Qobuz is rate limited
- Failed downloads are put on a wanted list and retried later
- Can download an MP3 when there is no FLAC, and replaces it later
- **ffmpeg** is used to embed metadata and cover art into the final FLAC files
- The UI is designed to be **mobile-friendly** and straightforward
- Genres are sadly not available through the **hifi-api**, so these are retrieved from [MusicBrainz](https://musicbrainz.org)..

## Tech Stack
- **Next.js**
- **TypeScript**

## Requirements

- **ffmpeg** (required for embedding metadata and cover art)
- **hifi-api**
- [TIDAL developer account](https://developer.tidal.com/documentation) (used for downloads and metadata)
  - This is where you get your `TIDAL_CLIENT_ID` and `TIDAL_CLIENT_SECRET`

## Getting started
Copy the `example.env` file to `.env` and fill in the required environment variables. If you use docker-compose, you can also copy `docker-compose.example.yml` to `docker-compose.yml`, it will use the `.env` file automatically.

The container runs without root, as user ID 1000. That user needs write access to the mounted music and data folders, for example with `sudo chown -R 1000:1000 ./music`.

### .env variables
#### Required
- `TIDAL_CLIENT_ID`: Your TIDAL API client ID.
- `TIDAL_CLIENT_SECRET`: Your TIDAL API client secret.
- `HIFI_SOURCES`: Comma-separated list of hifi-api source URLs.

#### Login (OIDC, optional)
Without these variables, Music Yoinker runs without a login. Set `AUTH_OIDC_ISSUER` to require logging in through an OIDC provider (Pocket ID, Authentik, Keycloak, ...) on every page and API route; the other variables below are then required too. Register `<AUTH_URL>/api/auth/callback/oidc` as the redirect URI at your provider.
- `AUTH_OIDC_ISSUER`: The issuer URL of your OIDC provider. Leave unset to disable the login.
- `AUTH_OIDC_CLIENT_ID`: The client ID registered at your provider.
- `AUTH_OIDC_CLIENT_SECRET`: The client secret registered at your provider.
- `AUTH_URL`: The public URL Music Yoinker is reached on, e.g. `https://yoinker.example.com`.
- `AUTH_SECRET`: A random secret that signs the session cookie. Generate one with `openssl rand -base64 32`.

Only the `openid` scope is requested; no name, email or other profile information is stored.

##### Testing the login locally
`docker-compose.oidc.yml` runs a local [Pocket ID](https://pocket-id.org) for development, and `npm run setup-oidc` configures it and fills in the `AUTH_*` variables in your `.env`:
```bash
docker compose -f docker-compose.oidc.yml up -d
npm run setup-oidc   # prints a one-time login code
npm run dev
```
Then open http://localhost:3000, click "Log in" and enter the printed code. Run `npm run setup-oidc` again whenever you need a new code. This setup uses public keys and a test user, so never use it in production.

#### Discovery (ListenBrainz)
The Discover page suggests tracks you haven't heard yet, based on what you listen to on [ListenBrainz](https://listenbrainz.org), and lets you play them in the browser before adding them to your library. It only asks for your ListenBrainz username; nothing needs to be configured. See [docs/discovery.md](docs/discovery.md) for how it works.

Any track, on any page, can also be played in the browser without downloading it. Previews stream at 320 kbps (AAC on Tidal, MP3 on Qobuz and NetEase); downloads are lossless, unless `ALLOW_LOSSY` is on.

#### Similar artists
The *Similar artists* tab on an artist's page shows up to 20 artists that people on ListenBrainz play together with that artist. Nothing needs to be configured, and no ListenBrainz account is needed. Artists that none of your sources have are left out.

#### Following artists
Press "Follow" on an artist's page and their releases of the last 30 days show up on the homepage. Followed artists are checked once a day. Turn on "Download new releases" for an artist to also add everything released from that day on to your library automatically. The list is shared by everyone who uses the same Yoinker, and is stored in `DATA_DIRECTORY`.

#### Spotify import
The Import page downloads the songs of a Spotify playlist from your configured sources. Export the playlist to CSV with [Exportify](https://exportify.app) and drop the file on the page; no Spotify API keys are needed. Songs you already have are skipped. Each song is taken from the album in the CSV if a source has it, and otherwise from another release. Lookups on Qobuz are spread out to stay within its rate limit, so long playlists take a while.

With `CLEAN_EXISTING_DOWNLOADS=true`, importing one song of an album first removes that album's existing files, like any other download.

#### Development
- `MUSIC_DIRECTORY`: The path where music files will be stored outside the container. Make sure to map this to a persistent volume on your host machine.
- `DATA_DIRECTORY`: The path where application data will be stored outside the container. Make sure to map this to a persistent volume on your host machine.

#### Optional
- `NETEASE_SOURCES`: (optional) Comma-separated base URLs of a hosted NeteaseCloudMusicApi, e.g. `https://ncm.squid.wtf/api`. Adds NetEase Cloud Music as a source; tracks without a lossless version there are only downloaded from it with `ALLOW_LOSSY=true`.
- `ALLOW_LOSSY`: (optional) Download an MP3 when NetEase has no FLAC, and replace it once a source has one. Default is `false`.
- `CLEAN_EXISTING_DOWNLOADS`: (optional) Whether to clean existing downloads before downloading new albums. Default is `false`.
- `CLEAN_EXISTING_DOWNLOADS_TTL_SECONDS`: (optional) Time-to-live in seconds for cleaning existing downloads. Default is `3600` (1 hour).
- `TRACK_DISC_SEPARATOR`: (optional) Separator used between disc number and track number in filenames. Default is `.`. When you want to use special characters or spaces, wrap the value in quotes (e.g., `" - "`).
- `TRACK_TITLE_SEPARATOR`: (optional) Separator used between track number and track title in filenames. Default is ` `. When you want to use special characters or spaces, wrap the value in quotes (e.g., `" - "`).
- `TRACK_PAD_LENGTH`: (optional) Number of digits to pad track numbers to. Default is `1`.
- `RELEASE_CHECK_INTERVAL_HOURS`: (optional) Hours between checks for new releases of followed artists. Default is `24`; `0` turns the checks off.
- `LOG_LEVEL`: (optional) Controls which log messages are shown in the console. Default is `info`. <br> Possible values are `error`, `warn`, `info`, `http`, `verbose`, `debug`, `silly`.

## Migrator
A migration script is built to help migrate existing or old downloads to the new format used by Yoinker. You can run it with:

```bash
npm run migrate -- --dir "/path/to/your/music"
```

If no directory is specified, it will use the `HOST_MUSIC_DIRECTORY` from the `.env` file. For more options, run:
```bash
npm run migrate -- --h
```

The migrator will scan the specified directory (and its subdirectories) for existing downloads and update their filenames and metadata to match the congigured format.

To check whether or not a file needs to be migrated we add a custom tag `AppVersion` to each file. If the file's `AppVersion` is lower than the current app version, it will be migrated. The migrator will be ran automatically on app start to ensure all files are up to date.

## Metadata Refresh
If you need to rebuild tags and embedded artwork for an existing library without renaming files, use the metadata refresh script:

```bash
npm run refresh-metadata -- --dir "/path/to/your/music"
```

By default it scans `MUSIC_DIRECTORY` from `.env`. Add `--dry-run` first if you want to review what would be refreshed before rewriting files.

This is especially useful if you have dabbled around with Lidarr or other tools that may have written incorrect metadata to your files. The refresh script will attempt to fix any issues and ensure your library is consistent.

## Disclaimer

This project is intended for **personal and educational use only**.
Ensure compliance with TIDAL’s terms of service and applicable laws.

