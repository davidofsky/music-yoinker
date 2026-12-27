# Discovery

> Status: implemented on the `feature/discovery` branch. Code: `src/lib/listenbrainz.ts`, `src/lib/discovery.ts`,
> `src/app/api/{discover,preview}`, `src/app/discover/page.tsx`, `src/app/components/Player`.

Discovery suggests music you haven't heard yet, based on what you listen to, as recorded on
[ListenBrainz](https://listenbrainz.org).
You can play every suggestion in the browser right away and add it to your library with one click.

ListenBrainz has no audio, and its own recommendations need a login. So Yoinker builds the
recommendations itself from your public listening stats and the similar-tracks data from
ListenBrainz Labs. It then finds each suggestion on Tidal or Qobuz
so it can be played and downloaded.

## Overview

```mermaid
flowchart LR
  A["Your ListenBrainz username"] --> B["Seeds:<br/>your top + recent tracks/artists"]
  B --> C["Expand:<br/>similar recordings / artists"]
  C --> D["Filter:<br/>drop what you already know"]
  D --> E["Rank:<br/>score by how many seeds agree"]
  E --> F["Match on Tidal / Qobuz"]
  F --> G["Discover page:<br/>play in browser or add to library"]
```

## 1. Connecting ListenBrainz

Discover only needs your ListenBrainz **username**: listening stats on ListenBrainz are public,
so there is no API key, token or sign-in.

1. The Discover page asks for the username and checks it with `GET /api/discover/user?name=…`,
   which returns `{ exists }` (ListenBrainz answers 404 for unknown users).
2. The name is saved in the browser's localStorage (`listenbrainz-user`). Nothing is stored on the server.
   To switch users, clear that key.

Your scrobbles must already go to ListenBrainz. Most scrobblers can send to it directly, and
ListenBrainz can import a Last.fm history.

If OIDC login is enabled, the Discover routes stay behind it like every other API route.
The ListenBrainz username only says *whose listening* to use, not *who may use Yoinker*.

## 2. Seeds: what you listen to

Five calls to `https://api.listenbrainz.org/1`, run in parallel:

| Call | Used for |
|---|---|
| `stats/user/{u}/recordings` (`week`, 30) | main track seeds |
| `user/{u}/listens` (20) | recent seeds, so the feed follows what you're into *now* |
| `stats/user/{u}/artists` (`week`, 20) | artist seeds for "Similar artists" |
| `stats/user/{u}/recordings` (`all_time`, 1000) | the "already known" tracks, used only for filtering |
| `stats/user/{u}/artists` (`all_time`, 500) | the "already known" artists |

Each seed gets a weight based on how much you play it, `log(1 + listens)`, so that one
obsessive week doesn't take over the feed. Recent tracks without a listen count get weight 1.
Similarity is looked up by MusicBrainz recording ID, so listens that ListenBrainz couldn't map to
a recording are not used as seeds. Stats are recalculated by ListenBrainz about once a day;
a new account gets `204` (no stats) until then.

## 3. Expanding: similar tracks and artists

Two batched calls to `https://labs.api.listenbrainz.org`:

- `POST similar-recordings/json` with all seed recording IDs;
- `POST similar-artists/json` with all artist seed IDs.

Each result has a raw `score` (how often listeners play the two together). It is scaled to 0–1
per seed, by dividing by that seed's highest score. Requests send `User-Agent: music-yoinker/<version>`
and wait once when rate-limited (HTTP 429). A full refresh is 7 requests and takes a few seconds.

## 4. Filtering: only new music

A candidate is dropped if:

- it's in your "already known" set: your top 1000 tracks of all time, or your recent listens;
- it's one of the seeds;
- it's already in your Yoinker library (`Downloader.IsTrackDownloaded`), once it has been matched (step 6).

Track identity is compared by a normalised `artist + title`: lower-cased, accents stripped, and
suffixes such as `(Remastered 2011)` or `- Radio Edit` removed. This catches the same song under slightly different names.

## 5. Ranking

The score of a candidate track `t` is:

```
score(t) = Σ over seeds s that suggested t:  weight(s) × match(s, t)
```

A track that several of your favourite songs point to ranks above one that a single seed
suggested strongly. Two rules keep the feed varied:

- **at most 2 tracks per artist** in the final list;
- similar artists are ranked the same way, and artists you already listen to (your top 500) are left out.

The top ~50 tracks and ~20 artists make up the feed.

## 6. Matching to Tidal / Qobuz

ListenBrainz only gives `artist + title`. To play or download a track, Yoinker searches
`musicRepository.searchTrack("<artist> <title>")` and picks the best result:

1. normalised title and main artist must both match;
2. prefer the original version: no `live`, `remix`, `acoustic` and similar, unless the suggested title has them too;
3. prefer Tidal when both providers have the track, because Qobuz allows only ~40 requests a minute.
   NetEase, when configured, is tried last.

Tracks with no good match are hidden, not shown greyed out.

Matching is the expensive step, so:

- tracks are matched **in batches of 10**: the first batch when the page opens, the next ones only when you click *Load more*;
- results are remembered in the **browser's localStorage** (`discover-matches`, at most 5000, oldest dropped
  first; "not found" for 7 days). A remembered track is not searched again; the page only asks
  `POST /api/discover/library` whether it is in the library now, which reads the music folder and uses no searches.
  A search that *failed* (e.g. rate-limited) is not remembered, so it is tried again next time.
- the server also keeps matches in memory until it restarts, shared by all browsers.

Similar artists are *not* matched upfront, because that would cost extra Qobuz requests. They are shown
as chips, and clicking one runs the normal artist search (`/?q=<name>&mode=artists`).

## 7. The Discover page

`/discover`, linked from the banner on the empty homepage:

- **Not connected:** a username field and a *Connect* button.
- **Connected:**
  - *Tracks for you*: the ranked tracks, shown in the shared `MediaGrid`. Each card has a play
    button and the usual downloading and downloaded indicators.
  - *Artists you might like*: similar-artist chips, each showing which of your artists it came from.
  - The ListenBrainz username.

The feed is cached on the server for 6 hours per ListenBrainz user, so opening the page again is
instant. A new feed is built after the 6 hours, or with *Try again* when building one failed.

`GET /api/discover?user=<name>[&refresh=1]` returns the ranked, unmatched feed.
`POST /api/discover/match` takes a batch of up to 20 `{ artist, title }` and returns, for each,
`{ status: 'found', track }`, `{ status: 'missing' }` or `{ status: 'failed' }`.
The page leaves out tracks that are already in the library. A track you download from Discover shows the downloading spinner, but no checkmark afterwards.

## 8. Playing a discovered track

Playback is a separate feature, but discovery depends on it:

- `GET /api/preview?id=<trackId>&source=<tidal|qobuz|netease>` resolves a stream URL through the
  provider and proxies it to the browser, forwarding `Range` so seeking works.
  It is a proxy because Qobuz needs Origin/Referer headers and the CDNs don't allow CORS.
- Previews stream at **320k lossy** (Tidal `HIGH` AAC, Qobuz MP3 320): they start fast, seeking works, and they play on
  iOS Safari. Downloads stay lossless.
- A player bar at the bottom of the screen stays visible on every page and shows artwork, title, artist,
  play/pause, a seek bar and an *Add to library* button.

## Configuration

None. ListenBrainz needs no API key.

## Limitations

- Discovery is only as good as ListenBrainz's similarity data. Niche artists with few listeners may get
  few or no suggestions.
- The "already known" filter only covers your top 1000 tracks plus recent ones. A song you played
  twice five years ago can still show up.
- Some suggestions aren't on Tidal or Qobuz and are left out.

## Possible later additions

- **Radio mode:** keep playing similar tracks after the current one ends.
- **Love on ListenBrainz** from the player (needs a user token).
