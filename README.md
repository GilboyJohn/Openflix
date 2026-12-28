<p align="center"><img src="public/icon-192.png" width="76" height="76" alt=""></p>
<h1 align="center">Openflix</h1>
<p align="center"><strong>No more juggling streaming subscriptions for movies you already own.</strong></p>
<p align="center">Bring your drives together. Pick up where you left off on your phone, computer or TV.</p>
<p align="center"><a href="#quickstart">Quickstart</a> · <a href="#try-the-demo">Try the demo</a> · <a href="docs/SOURCES.md">Connect a NAS</a> · <a href="docs/CUSTOMIZE.md">Customize</a> · <a href="CHANGELOG.md">Release notes</a> · <a href="CONTRIBUTING.md">Contribute</a></p>
<p align="center"><img src="https://github.com/GilboyJohn/Openflix/actions/workflows/verify.yml/badge.svg" alt="Verification status"> <img src="https://img.shields.io/badge/Node.js-24.13%2B-08745f" alt="Node.js 24.13 or newer"> <img src="https://img.shields.io/badge/license-MIT-08745f" alt="MIT license"></p>
<p align="center"><a href="docs/preview.jpg"><img src="docs/preview.jpg" width="1000" alt="Openflix Home featuring Caminandes with Play and More Info above a shelf of five Blender shorts"></a><br><em>Open Caminandes from Home or browse the five Blender shorts below.</em></p>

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

Have FFmpeg with libx264 encoding and PNG and WebP decoding on your PATH or set `OPENFLIX_FFMPEG` to the full executable path. Run this command after installing dependencies.

```sh
npm run demo
```

The current source includes five Blender open movies and two episodes of *Caminandes* as **12-second silent still samples**. Openflix uses [locally bundled artwork](tools/demo-stills/README.md) to test browsing, playback and offline downloads. It fetches no films, soundtracks or artwork when you run the demo.

Use the loopback URL and one-time PIN shown in the terminal. Create a test profile, search for **Spring** and choose **Play**. The picture stays still while the player advances for 12 seconds. Press Ctrl+C to stop the demo and clean up its temporary library. The demo leaves your configured drives alone.

### Explore the new title pages

Use a touch screen or a browser’s phone emulation to try the full-screen layout. The demo works with discovery off.

**Pick a movie.** Open **Spring** and choose **Collection** to see the other Blender Open Movies. **More Like This** suggests titles from your library. Use **My List** to save one, **Rate** to record a preference, or **Share** to send a recommendation. Recipients still need library access.

<p align="center"><a href="docs/title-movie.png"><img src="docs/title-movie.png" width="340" alt="Spring movie page with Play, Download, My List, Rate, Share and the Blender Open Movies collection"></a><br><em>Choose Collection to browse related films without leaving the title page.</em></p>

**Follow a series.** Open **Caminandes → Episodes**. Pick **Llama Drama** or **Gran Dillama** to play the corresponding still. Choose **Set Reminders** to receive an in-app alert when a rescan finds a new episode. On a compatible browser, tap the download arrow beside one episode or choose **All → Download all** for the season. Previously saved episodes are skipped.

<p align="center"><a href="docs/title-series.png"><img src="docs/title-series.png" width="340" alt="Caminandes series page with Set Reminders, the Episodes tab, a season download control and Llama Drama"></a><br><em>Open Episodes to play one sample or save both for offline playback.</em></p>

**Find a title you don’t own yet.** With [optional discovery](docs/CUSTOMIZE.md#optional-services) enabled, you can save a listing to My List or request a library copy. Check the bell for a receipt and an alert when Openflix finds a unique match. The full movie or episode plays only from your configured library.

### Update the web app

After the owner updates and restarts the server, Openflix checks for a new web app build when you return online, switch back to the tab or leave it open for 15 minutes. The prompt waits while you watch, download, type or use another dialog.

Choose **Update now** to reload from your own server. Unlock your profile again to continue. **Later**, Escape and TV Back keep this tab on the current version and dismiss the offer for that build. To update after choosing Later, open **Settings → App updates**. Choose **Check for updates** if needed, then **Update now**.

<p align="center"><a href="docs/update.png"><img src="docs/update.png" width="800" alt="Openflix update prompt with Later and Update now over the Singularity still"></a><br><em>Choose Later to keep browsing. This test uses a simulated server update.</em></p>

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

For the browser tests, set `OPENFLIX_FFMPEG` to the FFmpeg executable to include real season downloads and playback. Use `OPENFLIX_TEST_CHANNEL=chrome` to run with an installed Chrome that supports H.264. Without that FFmpeg setting, the browser tests use synthetic catalog entries and skip the media transfer and decoding steps.

[Contributions](CONTRIBUTING.md) are welcome. Share your device and NAS compatibility results in [Discussions](https://github.com/GilboyJohn/Openflix/discussions). Remove names, addresses, media paths and credentials before posting.

## Credits and license

[Gilbert John Maskarino](https://github.com/GilboyJohn) maintains Openflix with help from [contributors](https://github.com/GilboyJohn/Openflix/graphs/contributors). Openflix code and original artwork are available under the [MIT License](LICENSE).

The demo and screenshots use artwork by the Blender Foundation and the *Caminandes* creators under CC BY 3.0 and CC BY 4.0. See the [individual image credits, sources and licenses](tools/demo-stills/README.md) when reusing the stills or screenshots.

DM Sans and Anton ship under the [DM Sans](public/fonts/dm-sans-OFL.txt) and [Anton](public/fonts/anton-OFL.txt) SIL Open Font Licenses. Dependencies retain their own licenses. Third-party titles, media, artwork and trademarks belong to their respective owners.
