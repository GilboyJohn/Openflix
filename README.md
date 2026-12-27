<p align="center"><img src="public/icon-192.png" width="88" height="88" alt="Openflix mark" /></p>
<h1 align="center">Openflix</h1>
<p align="center"><strong>Browse movies from several drives in one library. Pick up where you left off on another screen.</strong></p>
<p align="center">Run the server on your own computer and watch on a phone, browser or TV.</p>
<p align="center">
  <a href="https://github.com/GilboyJohn/Openflix/actions/workflows/verify.yml"><img src="https://github.com/GilboyJohn/Openflix/actions/workflows/verify.yml/badge.svg" alt="Verification status" /></a>
  <a href="#quickstart"><img src="https://img.shields.io/badge/Node.js-24.13%2B-08745f?style=flat-square" alt="Node.js 24.13 or newer" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-08745f?style=flat-square" alt="MIT license" /></a>
</p>
<p align="center">
  <a href="#quickstart"><strong>Quickstart</strong></a> ·
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="docs/SOURCES.md">Connect a NAS</a> ·
  <a href="docs/CUSTOMIZE.md">Customize</a> ·
  <a href="CHANGELOG.md">Release notes</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>
<p align="center">
  <a href="docs/preview.jpg"><img src="docs/preview.jpg" width="1000" alt="Openflix Home features the mountain landscape of Sage Valley above the From Your Library row of demo titles." /></a><br />
  <sub>The demo generates its own scenery. Try all six titles before connecting a drive.</sub>
</p>

Openflix is a self-hosted media server for your own movies, series and home videos. Point it at a local disk, an external SSD and a mounted NAS. Browse them together without copying every file first. There is no Openflix subscription, account portal or remote service required.

## Quickstart

Use **Node.js 24.13 or newer** and an interactive terminal. Start with a dedicated folder containing an MP4 that your browser supports. Give the server read-only access to that folder.

```sh
git clone https://github.com/GilboyJohn/Openflix.git
cd Openflix
npm ci --ignore-scripts
npm run setup
npm start
```

Open [127.0.0.1:4880](http://127.0.0.1:4880) on the host. Enter the one-time owner PIN printed by setup within 15 minutes. Choose **Add profile** and set a separate four-digit profile PIN. Keep the owner PIN private. Rerun setup on the host if it expires.

In a second terminal in the same directory, register one or more media folders. Replace these paths with folders on your own host.

```sh
node owner.mjs add-folder "/mnt/storage/Movies"
node owner.mjs add-folder "/mnt/nas/Series"
```

On Windows use paths such as `'D:\Movies'` or `'\\nas\media\Series'` in PowerShell. Open **Settings → Media sources → Rescan library**. Select a movie and press **Play**. Compatible MP4 files work directly. Other supported containers require FFmpeg. See [drive setup, folder naming and offline shares](docs/SOURCES.md).

## Try the demo

Have FFmpeg with H.264 encoding on your PATH or set `OPENFLIX_FFMPEG` to the full executable path. Run this command after installing dependencies.

```sh
npm run demo
```

The demo creates seven silent animations in a temporary library, including a two-episode series. Use the loopback URL and one-time PIN shown in the terminal, create a test profile, and search for **Horizons**. Press Ctrl+C to stop the demo and clean up its temporary library. The demo leaves your configured drives alone.

### Choose an episode on a phone

<p align="center">
  <a href="docs/horizons.jpg"><img src="docs/horizons.jpg" width="285" alt="A phone-sized Horizons panel with Play, My List, Download an episode and two episode rows, Sandstone and First Frost." /></a><br />
  <sub>Search for Horizons. Pick Sandstone or First Frost, or add the series to My List for later.</sub>
</p>

The demo runs on the host computer. To try the narrow layout there, reduce
the width of the browser window. To watch from a second device, use the
[private network setup](docs/CUSTOMIZE.md#other-screens-and-https).

## Inside the library

| Feature | How it works |
| --- | --- |
| Multiple sources | Add, label, pause and rescan approved local and network folders. A sleeping NAS can keep its last known listings. |
| On-demand playback | Scans read file metadata. Play prepares a cached copy, with a 500 GB default ceiling and 90-day retention. Originals stay in place. |
| Profiles | Invite a household, manage devices, and give each viewer a PIN, watch history, list and picture. |
| Player | Scrub, skip ten seconds, choose playback speed and use alternate quality or subtitle tracks when supplied. |
| Offline viewing | Save encrypted copies in a compatible browser. Unlock Downloads with your profile PIN. Signing out clears this device's copies. |
| Design | Set a house name and visual defaults. Each browser can select its own accent, title size, backdrop and opening animation. |
| Screens | Use the responsive web app, install the PWA in a supported browser or open `/?tv=1` for remote navigation. |
| Administration | Manage storage, check current playback, approve email addresses and send in-app updates. |

**Your media stays yours.** Openflix includes no commercial films, provider credentials or subscription entitlements. Optional online discovery shows metadata and authorized embeds. A listing requires a matching copy in your own library to play the full title. Use media you have permission to stream.

## Run it for your household

Create a guest PIN with `node owner.mjs invite "Family"`. Owners can also approve an address in **Settings → Email access**, create a PIN and send it using their email app. Invitations expire in 15 minutes. By default a household can link three devices and create three profiles. Each profile can cache five movies and five series. All episodes of a series share one series slot.

The default listener is local to the host. Read [configuration and HTTPS](docs/CUSTOMIZE.md) before connecting other devices. See [Security](SECURITY.md) for permissions, data handling and private reports.

## Development

```sh
npm test
npx playwright install chromium
npm run test:ui
```

[Contributions](CONTRIBUTING.md) are welcome. Share your device and NAS compatibility results in [Discussions](https://github.com/GilboyJohn/Openflix/discussions). Remove names, addresses, media paths and credentials before posting.

For a playback problem, [report the smallest failing example](https://github.com/GilboyJohn/Openflix/issues/new?template=bug_report.yml).
For a new workflow, [suggest a feature](https://github.com/GilboyJohn/Openflix/issues/new?template=feature_request.yml).
See the [review checklist](CONTRIBUTING.md#request-review) before opening a pull request.

## License

Openflix code and original artwork are available under the [MIT License](LICENSE). DM Sans and Anton ship under the [DM Sans](public/fonts/dm-sans-OFL.txt) and [Anton](public/fonts/anton-OFL.txt) SIL Open Font Licenses. Dependencies retain their own licenses. Third-party titles, media, artwork and trademarks belong to their respective owners.
