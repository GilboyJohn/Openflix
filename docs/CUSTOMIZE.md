# Make Openflix yours

## Appearance

Choose **Viewer menu → Settings → Appearance**. Changes apply to profiles using this browser, including the offline interface. **Restore defaults** removes the local override. The viewer menu also offers a photo upload and a choice of 24 original portraits. Use image files you have permission to share.

For installation-wide defaults set environment variables before startup. Restart the service after changing them. Keep the same private data directory when running owner commands. The app reads the process environment directly.

| Variable | Default | Accepted values |
| --- | --- | --- |
| `OPENFLIX_NAME` | Openflix | Public name up to 24 characters. Used for the wordmark and install manifest. |
| `OPENFLIX_ACCENT` | lagoon | lagoon, amber, orchid, sky |
| `OPENFLIX_DENSITY` | standard | standard, compact, large |
| `OPENFLIX_BACKDROP` | peaks | peaks, plain |
| `OPENFLIX_MOTION` | system | system, reduce |
| `OPENFLIX_OPENING` | show | show, skip |

For example, to call an installation Lantern and use amber accents on PowerShell, run the following in the same terminal you use to start Openflix.

```powershell
$env:OPENFLIX_NAME = 'Lantern'
$env:OPENFLIX_ACCENT = 'amber'
$env:OPENFLIX_CACHE_DAYS = '30'
npm start
```

On Linux or macOS, use `OPENFLIX_NAME=Lantern OPENFLIX_ACCENT=amber OPENFLIX_CACHE_DAYS=30 npm start`.

Under **Settings** each profile can choose autoplay, resume and captions. With discovery enabled, viewers can restrict previews to their library. On the host, use `public/tokens.css` for deeper visual changes, `public/brand.svg` and `public/icon-*.png` for artwork and `public/style.css` for the opening sequence. Keep an accessible name for the wordmark, preserve reduced motion and regenerate install icons when changing identity.

## Storage and limits

| Variable | Default | Accepted values |
| --- | --- | --- |
| `OPENFLIX_HOME` | Local app data | Private, persistent directory outside the source tree and media folders. Defaults to `%LOCALAPPDATA%\Openflix` on Windows, otherwise `~/.local/share/Openflix`. |
| `OPENFLIX_MEDIA_ROOTS` | [] | JSON array of approved, absolute media directory paths. See [Media sources](SOURCES.md). |
| `OPENFLIX_SCAN_SECONDS` | 60 | 15–86400 seconds between library scans |
| `OPENFLIX_CACHE_DAYS` | 90 | 1–3650 days for newly prepared copies. Existing copies retain their expiry. |
| `OPENFLIX_MAX_FILE_GIB` | 32 | 1–10000 GiB per prepared video |
| `OPENFLIX_RESERVE_GIB` | 2 | 0–10000 GiB of free space to reserve |
| `OPENFLIX_TRANSFERS` | 3 | 1–16 simultaneous transfers |
| `OPENFLIX_DEVICE_LIMIT` | 3 | 1–100 linked devices per household |
| `OPENFLIX_PROFILE_LIMIT` | 3 | 1–100 profiles per household |
| `OPENFLIX_MOVIE_LIMIT` | 5 | 1–10000 cached movies per profile |
| `OPENFLIX_SERIES_LIMIT` | 5 | 1–10000 cached series per profile |
| `OPENFLIX_FFMPEG` | PATH | Absolute executable path for optional conversion and the demo |

Owners can set the overall cache ceiling in **Settings → Cache storage** from 1 to 100,000 decimal GB. It starts at 500 GB. It must cover all cached and reserved bytes. This limit applies to the video cache. The database, metadata, source files, backups and browser downloads use separate storage. A cached copy can be shared across profiles, each of which uses a slot. Removing a title from one profile leaves other claims intact.

## Your own posters and captions

For curated entries, place a private `catalog.json` array inside `OPENFLIX_HOME`. This trusted file supplements indexed folders. Avoid listing a source twice. Place the artwork and WebVTT file under `OPENFLIX_HOME/art/`. Restart after editing the catalog.

```json
[
  {
    "id": "harbor",
    "title": "Harbor Lights",
    "genre": "Travel",
    "year": 2026,
    "description": "A walk along the harbor at dusk.",
    "source": "/srv/curated/harbor.mp4",
    "art": "/art/harbor.jpg",
    "captions": "/art/harbor.vtt",
    "height": 1080,
    "qualities": [{"height": 720, "source": "/srv/curated/harbor-720.mp4"}]
  }
]
```

The title pages also accept a positive numeric `tmdbId`, a short `maturity` label, a `collection` name and lists of names for `cast`, `directors` and `creators`. Use `limitedSeries: true` on a series. Each episode can supply its own description, running time in `minutes` and authorized artwork. Only include details and format labels you can verify.

Remove fields for missing files. Supply a dedicated preview in `OPENFLIX_HOME/previews/harbor.mp4`. Use trusted local sources. The operator catalog can point to absolute files and HTTPS media URLs outside the browser's drive selector, so restrict write access to the operator.

## Other screens and HTTPS

The default is `127.0.0.1` on `PORT=4880`. For a reverse proxy, keep this loopback binding and set `OPENFLIX_ORIGIN` to the exact external HTTPS origin without a trailing slash, for example `https://watch.example.org`. Terminate TLS at the proxy and preserve the original Host, Origin, cookies and Range headers. Only trust a proxy under your control. Exclude query strings and credentials from access logs.

For direct TLS set `OPENFLIX_BIND` to the listening IP and supply `OPENFLIX_CERT`, `OPENFLIX_KEY` and `OPENFLIX_ORIGIN`. Use a certificate trusted by your devices and restrict network access to your household. The origin must include a nonstandard port when used. Open the HTTPS address in a modern browser. PWA installation, storage quotas and offline playback depend on browser support. The TV layout is a web interface. Use `/?tv=0` to force the regular layout.

## Optional services

- **Google sign-in** requires HTTPS. Create your own Web application OAuth client with the exact `/auth/google/callback` redirect at your origin. Store its downloaded JSON privately as `OPENFLIX_HOME/google-oauth.json`. Only an approved or linked guest identity can sign in this way. Owner pairing stays on the host.
- **Discovery** is off by default. Set `OPENFLIX_DISCOVERY=1` to enable third-party charts, title matching, metadata, artwork and optional embedded previews. Integrations include JustWatch, Netflix Tudum, TVmaze, Wikidata, Cinemeta, MetaHub and YouTube. Some charts use the Philippines region. Coverage and availability depend on those services. Server lookups can disclose title identifiers to providers. An embedded video connects the viewer to its host. Enable these features only where permitted.
- **TMDB title search** is a second opt-in. Set both `OPENFLIX_DISCOVERY=1` and `OPENFLIX_TMDB=1` before starting the server. The host downloads TMDB’s daily movie and TV ID exports and builds a local search index in `OPENFLIX_HOME/tmdb.sqlite`. Allow extra disk space for the index and its replacement during updates. The first build may take a while. Once ready, search by title or numeric ID. Results are metadata. They contain no movie or episode files. Only enable this option if your use is permitted by the provider. This product uses the TMDB API but is not endorsed or certified by TMDB.
- **Requests and reminders** appear under the bell. You receive a receipt for your request and another update when the library can match it. Only an unlocked owner can review incoming requests from guest households. Choose **Set Reminders** on a local series to follow new episodes for the active profile. On desktop, use **Episode reminders**. Turn it off with the same control.
- **Invitations** are separate from in-app alerts. Email invitations are prepared locally for the owner to send. Openflix has no bundled mail account or SMTP secret.
- **Updates** are served from your installation. Review changes, update the host checkout and lockfile dependencies, and restart the process. Devices check for the new app version and can use **Settings → Check for updates**.
