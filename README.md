<p align="center">
  <img src="docs/logo.svg" width="96" alt="LoLPick">
</p>

<h1 align="center">LoLPick</h1>

<p align="center">
  <b>Turn your phone into a remote control for the League of Legends client.</b><br>
  Start the queue, accept the game, ban and pick your champion… away from the PC.
</p>

<p align="center">
  <b>English</b> · <a href="README.fr.md">Français</a>
</p>

<p align="center">
  <a href="https://github.com/ImSoToxicc/LoLPick-releases/releases/latest/download/LoLPick.exe"><img src="https://img.shields.io/badge/Download-LoLPick.exe-c8aa6e?style=for-the-badge&logo=windows&logoColor=white" alt="Download LoLPick.exe" height="44"></a>
</p>

<p align="center">
  <a href="https://github.com/ImSoToxicc/LoLPick-releases/releases/latest"><img src="https://img.shields.io/badge/version-v1.5.0-0ac8b9" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/open%20source-MIT-0b1220" alt="Open source, MIT licence"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0b1220" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/install-none-0b1220" alt="No installation">
  <img src="https://img.shields.io/badge/price-free-0b1220" alt="Free">
</p>

<br>

<table align="center">
  <tr>
    <td align="center"><img src="docs/salon.jpg" width="230" alt="Game mode and roles"><br><sub><b>Game mode and roles</b></sub></td>
    <td align="center"><img src="docs/partie-trouvee.jpg" width="230" alt="Game found"><br><sub><b>Game found</b></sub></td>
    <td align="center"><img src="docs/ban.jpg" width="230" alt="Banning a champion"><br><sub><b>Ban</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/choix.jpg" width="230" alt="Picking a champion"><br><sub><b>Pick</b></sub></td>
    <td align="center"><img src="docs/composition.jpg" width="230" alt="Final composition"><br><sub><b>Final composition</b></sub></td>
    <td align="center"><img src="docs/accueil.jpg" width="230" alt="Launching League remotely"><br><sub><b>Launch League remotely</b></sub></td>
  </tr>
</table>

> [!NOTE]
> The LoLPick interface is currently **in French**. Champion, spell and queue names come from your League client, in its own language.

---

## ✨ What you can do from your phone

| | Feature |
| :---: | --- |
| 🚀 | **Launch League** remotely, even if the Riot Client is closed, without clicking "Play" |
| 🎮 | **Choose the game mode** and your **two roles** |
| 🔎 | **Start or cancel the queue**, with the timer and the estimated wait |
| ✅ | **Accept the game**: a beep (and a vibration on Android) warns you, and LoLPick keeps the phone screen on while you queue |
| 🚫 | **Ban** any champion that is not banned yet |
| 🔒 | **Pick your champion**: search by name, **filter by position**, only playable champions are offered. Long press to pin a favourite |
| 👀 | **Follow the whole champion select** live: bans, picks of both teams, allies' intents, timer |
| ✨ | Change your **summoner spells**, use the **bench and rerolls** in ARAM |
| 🔁 | **Play again** in one tap |

Prepare your ban or pick in advance: LoLPick hovers it as soon as your turn starts, you only have to confirm.

## 🚀 Get started

1. **[Download `LoLPick.exe`](https://github.com/ImSoToxicc/LoLPick-releases/releases/latest/download/LoLPick.exe)** and double-click it. Nothing to install, no account.
2. A small window opens on the PC. **Scan its QR code** with your phone's camera, on the **same Wi-Fi** as the PC.
3. **Done.** Launch League from the phone (or as usual): LoLPick connects by itself.

> [!TIP]
> The phone then offers the address **`lolpick.local:8787`**. Add it to your home screen: it stays valid when your router changes the PC's address.

<p align="center">
  <img src="docs/fenetre-pc.png" width="420" alt="LoLPick window on the PC">
  <br><sub>The window on the PC: League status, QR code and connected phones</sub>
</p>

Closing the window does not stop LoLPick: it stays in the notification area next to the clock (on Windows 11, sometimes behind the `^` arrow). Click the icon to reopen it, right-click → *Quitter LoLPick* to stop it. To launch the game remotely, tick "Stay signed in" in the Riot Client.

## 🔍 Open source, and you can check it

**Everything is in this repository.** No account, no ads, no telemetry: LoLPick's code makes no Internet request. It only talks to the League and Riot clients on your PC and to the devices of your local network.

**The download is built from this code, in public.** Releases are not compiled on someone's computer: [GitHub Actions](.github/workflows/release.yml) builds `LoLPick.exe` from the tagged source and signs a [build provenance attestation](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations). With the [GitHub CLI](https://cli.github.com), you can verify that the file you downloaded really comes from here:

```powershell
gh attestation verify LoLPick.exe --repo ImSoToxicc/LoLPick-releases
```

GitHub also shows the SHA-256 of each release file, to compare with `Get-FileHash LoLPick.exe`. Or [build it yourself](#-build-from-source).

The exe is **not code-signed** (a certificate is expensive), so Windows SmartScreen may warn you the first time: *More info* → *Run anyway*.

### What LoLPick does on your PC

| | |
| --- | --- |
| Reads | the League client's `lockfile` or command line (to get the port and password of its local API), the Riot Client metadata (install folders) |
| Talks to | the League and Riot clients on `127.0.0.1` |
| Listens on | port 8787 (or the next free one) for your local network, and mDNS for `lolpick.local` |
| Writes | `%LOCALAPPDATA%\LoLPick` (settings, log, its own helper files) and the registry key `HKCU\Software\Classes\AppUserModelId\LoLPick` (notification name and icon) |
| Runs | PowerShell (notification icon, firewall check), the Riot Client (only when you ask to launch League), a WebView2 window |
| Needs administrator | only if you click *Autoriser LoLPick* to fix a Windows Firewall rule |

It does not read or modify the game's memory or files.

### Security model

- **No password, on purpose**: any device on the same network can open the page and drive the client. Fine at home; do not leave it running on a shared network (public Wi-Fi, LAN party, flat share).
- **Local network only**: connections from other addresses are refused, and the firewall rule LoLPick creates is limited to the local subnet.
- **Web pages cannot drive it behind your back**: requests from other origins are refused, the page cannot be framed, and only local host names are accepted (which blocks DNS rebinding).
- **Allow-list**: only the actions listed in [`server/actions.js`](server/actions.js) (plus launching League) exist; LoLPick is not an open proxy to the client API. Stopping it, reloading it and changing the firewall are only possible from the PC.

Found a flaw? Please [open an issue](https://github.com/ImSoToxicc/LoLPick-releases/issues).

## 🛠️ Troubleshooting

<details>
<summary><b>"Windows protected your PC"</b></summary>

Click **More info**, then **Run anyway**. On Windows 11, **Smart App Control** blocks unsigned programs altogether when enabled.

</details>

<details>
<summary><b>The phone cannot connect</b></summary>

- The phone must be on **the same Wi-Fi** as the PC: no mobile data, no guest network.
- If the LoLPick window shows a **Pare-feu Windows** card, click **Autoriser LoLPick** and accept the Windows prompt. The rule is tied to where the exe is: redo it if you move the file.
- If `lolpick.local` does not answer, use the numeric address shown in the window. With several addresses (VPN, WSL…), hover the address to see them all and take the `192.168.x.x` one.
- An antivirus with its own firewall may block LoLPick: allow it in its settings.

</details>

<details>
<summary><b>My antivirus quarantined it</b></summary>

Some antivirus products distrust any unknown program that listens on the network. Restore the file and add an exception, after verifying it as described above.

</details>

<details>
<summary><b>Updating, and why ~90 MB?</b></summary>

Quit LoLPick (right-click its icon), replace the old `LoLPick.exe` with the [latest one](https://github.com/ImSoToxicc/LoLPick-releases/releases/latest), start it again. Your settings are kept. The size is almost entirely the Node.js engine embedded in the file, so that there is nothing else to install.

</details>

## 📋 Requirements

- **PC**: Windows 10 or 11, 64-bit, with Riot's League of Legends client (Garena / Tencent clients are not supported).
- **Phone**: Android or iPhone with a recent browser.
- **Network**: PC and phone on the same Wi-Fi / router.

## 🧑‍💻 Build from source

Needs Windows, [Node.js](https://nodejs.org) 24 and [Rust](https://rustup.rs) (for the native window; without it the exe falls back to a browser window).

```bash
npm ci
npm run demo     # simulated client (queue, ready check, champion select with bots): http://localhost:8787/
npm start        # real client, in a console
npm run app      # like the exe: PC window + notification icon
npm run build    # -> dist/LoLPick.exe
```

| Path | Role |
| --- | --- |
| `server/index.js` | HTTP server, live state (Server-Sent Events), cached icon proxy, app mode |
| `server/lcu.js` | finds the League client, REST requests and event WebSocket |
| `server/state.js` | state sent to the pages (lobby, queue, ready check, champion select) |
| `server/actions.js` | actions the phone may trigger |
| `server/launcher.js` | launches League through the Riot Client, opens the PC window |
| `server/lan.js`, `mdns.js` | local network checks, `lolpick.local` |
| `server/firewall.js`, `tray.js`, `winpaths.js` | Windows Firewall, notification icon, Windows/Riot paths |
| `server/mock.js` | simulated client for demo mode |
| `public/` | phone interface (`app.js`) and PC window (`pc.js`), no framework |
| `native/window/` | frameless WebView2 window in Rust (tao + wry) |
| `scripts/` | exe build and release |

**Releasing** (maintainer): bump `version` in `package.json`, update the version badge in both READMEs, commit, push, then `npm run release -- notes.md`. The script checks the repository, pushes the tag, waits for GitHub Actions to build and publish, then checks the public download.

## 📄 Licence and credits

[MIT](LICENSE). Built with [Node.js](https://nodejs.org), [ws](https://github.com/websockets/ws), [node-qrcode](https://github.com/soldair/node-qrcode), [multicast-dns](https://github.com/mafintosh/multicast-dns), [tao](https://github.com/tauri-apps/tao) and [wry](https://github.com/tauri-apps/wry), each under its own licence.

The position icons in `public/app.js`, and the champion and spell art visible in the screenshots, belong to Riot Games and are **not** covered by the MIT licence.

LoLPick uses the League client's local API, which Riot does not officially support for third-party tools: use it at your own risk.

---

<p align="center"><sub>LoLPick isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing League of Legends. League of Legends and Riot Games are trademarks or registered trademarks of Riot Games, Inc.</sub></p>
