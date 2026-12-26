# Security policy

## Report a problem

Please [report a vulnerability privately](https://github.com/GilboyJohn/Openflix/security/advisories/new). Include the affected version, expected behavior, observed impact and a minimal reproduction with fictional data. Keep real library paths, account names, cookies, PINs, OAuth files and recordings out of reports. Do not test installations you do not own or administer. The current main branch receives fixes.

## Deployment boundary

- Run the server under a dedicated, unprivileged operating system account. Protect the writable data directory from other users. Use read-only mounts for media. Never use the source checkout, a shared folder or a public web root as the data directory.
- The host operator controls folder approvals, the private catalog, optional credentials and owner pairing. A person with terminal or data-directory access can administer this installation. Limit both. Use trusted sources and keep the operating system, Node.js, FFmpeg and browsers updated.
- Keep the default loopback listener or use [HTTPS on a private network](docs/CUSTOMIZE.md#other-screens-and-https). Restrict access at the firewall. Use a dedicated origin. Never forward client-supplied Host values without validation. The robots directive is a request to crawlers. Device pairing and profile authorization control library access.
- An owner PIN pairs an administrator device. Pair only a browser you control. Invite guests with separate household PINs. Revoke a lost device in Settings or use `node owner.mjs devices "Household name"` and `node owner.mjs unlink "Household name" DEVICE_ID` on the host. Revocation cannot reach disconnected devices instantly. Local copies may remain playable until expiry or reconnection.
- Keep OAuth client JSON, TLS keys, thumbnails, catalogs, invitation keys, databases, private backups and media out of version control. Before a backup, stop the server and secure the entire data directory. A restored backup may contain old session state.
- Restrict the trusted catalog and any external integrations to sources you control or trust. Disable optional discovery when unnecessary. A browser cannot add an arbitrary host path. Mount credentials belong in the operating system.
- The Windows entry point uses Microsoft Defender for video cache checks. Other operating systems need their own media scanning and host defenses. The application cannot certify that a file is safe.

## Privacy

The server stores profiles, device grants, viewing progress, preferences, requests and any configured contact information. An unlocked owner can see current viewing activity. In-memory activity reports expire after 45 seconds. Offline playback is excluded. Downloaded media is encrypted in browser storage and unlocked with a profile PIN. Use an operating system screen lock and disk encryption as well.

The shell cache contains public application resources. Do not put private media or personal information in app artwork, public branding or files under `public/`. A custom installation name is visible before sign-in.

## Repository controls

Verification uses the lockfile, read-only workflow permissions, pinned action revisions and synthetic fixtures. Review dependency updates, changes to workflows and authorization boundaries before merging. Never run untrusted contributions with production credentials or on a runner attached to real media.
