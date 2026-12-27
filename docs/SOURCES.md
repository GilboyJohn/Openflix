# Connect your media drives

Openflix indexes dedicated folders that the server can read. You can combine a local movie folder, an external SSD and several network shares in one library. Mount SMB or NFS shares with your operating system first. The browser never needs a file server password.

## Register folders from the host

Run the commands from the Openflix project directory as the same operating system user that runs the server. Keep `OPENFLIX_HOME` the same for the server and the commands. Each new folder joins the library immediately on the next scan.

**Linux or macOS**

```sh
node owner.mjs add-folder "/mnt/nas/Movies"
node owner.mjs add-folder "/mnt/nas/Series"
node owner.mjs add-folder "/Volumes/Travel SSD/Documentaries"
node owner.mjs folders
```

**Windows PowerShell**

```powershell
node owner.mjs add-folder 'D:\Movies'
node owner.mjs add-folder '\\nas\media\Series'
node owner.mjs folders
```

On Windows, a mapped drive letter can belong to just one desktop session. A UNC path works across sessions when the server account has permission. Use a dedicated subfolder inside the share. A drive or share root, a linked directory, an overlapping folder and the directory holding server data are all excluded.

## Let an owner choose from approved folders

To make folders available without automatically adding them, set `OPENFLIX_MEDIA_ROOTS` to a JSON array of absolute paths before starting the server. Pick folders that are separate from the ones registered through the CLI.

```sh
export OPENFLIX_MEDIA_ROOTS='["/mnt/nas/Movies","/mnt/second-drive/Shows"]'
npm start
```

```powershell
$env:OPENFLIX_MEDIA_ROOTS='["D:\\Movies","\\\\nas\\media\\Series"]'
npm start
```

Sign in as the owner and open **Settings → Media sources**. Choose **Add** beside an available folder and give it a recognizable name.

| Control | Effect |
| --- | --- |
| Rescan library | Read names, sizes and modification dates from connected folders. No video is downloaded during a scan. |
| Rename | Change the label in Settings. Folder and file names stay unchanged. |
| Disable or Enable | Pause indexing and hide a source's titles, or return them to the library. |
| Remove | Return the source to Available folders. Original files and the host approval remain intact. |

To revoke host approval for a CLI folder, run `node owner.mjs remove-folder "/mnt/nas/Movies"`. For an environment entry, remove its path from the array and restart the server. Previously cached copies follow the usual storage and expiry rules.

## Organize movies and episodes

```text
Movies/
  Night Passage (2024).mp4
Shows/
  Tide Line (2025)/
    Season 01/
      Tide Line S01E01 - The Crossing.mp4
      Tide Line S01E02 - The Landing.mp4
```

If two titles have similar names, add a known TMDB ID in brackets to the movie filename or series folder before scanning. For example, these fictional entries use the same number in separate movie and TV catalogs.

```text
Movies/North [tmdb-42].mp4
Shows/River [tmdb-42]/Season 1/S01E02 - Day.mp4
```

The tag is hidden from the display name. It helps match the right listing when the [optional title index](CUSTOMIZE.md#optional-services) is enabled. Duplicate and conflicting matches do not unlock playback. Tags alone never enable online discovery.

Openflix checks the library every minute by default. A disconnected source shows **Offline** and keeps its last known metadata so cached titles can still play. Reconnect the drive and rescan to pick up changes. If a large scan takes longer than eight seconds, the next scan collects its results. A missing source does not remove the other libraries.

Give the server account read-only access to the folders you intend to share. Keep server data and cache storage on a separate writable path. Inside a container, bind each media folder read-only and register its path **inside the container**. Use separate, persistent storage for the server data. Avoid broad mounts such as a home directory.
