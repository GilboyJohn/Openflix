<p align="center"><img src="public/icon-192.png" width="76" height="76" alt=""></p>
<h1 align="center">Openflix</h1>
<p align="center"><strong>No more juggling streaming subscriptions for movies you already own.</strong></p>
<p align="center">Bring your drives together. Pick up where you left off on your phone, computer or TV.</p>
<p align="center"><a href="#quickstart">Quickstart</a> · <a href="#try-the-demo">Try the demo</a> · <a href="docs/SOURCES.md">Connect a NAS</a> · <a href="docs/CUSTOMIZE.md">Customize</a> · <a href="CHANGELOG.md">Release notes</a> · <a href="CONTRIBUTING.md">Contribute</a></p>
<p align="center"><img src="https://github.com/GilboyJohn/Openflix/actions/workflows/verify.yml/badge.svg" alt="Verification status"> <img src="https://img.shields.io/badge/Node.js-24.13%2B-08745f" alt="Node.js 24.13 or newer"> <img src="https://img.shields.io/badge/license-MIT-08745f" alt="MIT license"></p>
<p align="center"><img src="docs/preview.jpg" width="1100" alt="Openflix Home with the animated mountain landscape of Sage Valley and a row of six locally generated demo titles"></p>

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

## License

Openflix code and original artwork are available under the [MIT License](LICENSE). DM Sans and Anton ship under the [DM Sans](public/fonts/dm-sans-OFL.txt) and [Anton](public/fonts/anton-OFL.txt) SIL Open Font Licenses. Dependencies retain their own licenses. Third-party titles, media, artwork and trademarks belong to their respective owners.
