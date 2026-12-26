<p align="center">
  <img src="docs/logo.svg" width="96" alt="LoLPick">
</p>

<h1 align="center">LoLPick</h1>

<p align="center">
  <b>Ton téléphone devient la télécommande du client League of Legends.</b><br>
  Lance la recherche, accepte la partie, bannis et choisis ton champion… sans être devant le PC.
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Français</b>
</p>

<p align="center">
  <a href="https://github.com/ImSoToxicc/LoLPick-releases/releases/latest/download/LoLPick.exe"><img src="https://img.shields.io/badge/T%C3%A9l%C3%A9charger-LoLPick.exe-c8aa6e?style=for-the-badge&logo=windows&logoColor=white" alt="Télécharger LoLPick.exe" height="44"></a>
</p>

<p align="center">
  <a href="https://github.com/ImSoToxicc/LoLPick-releases/releases/latest"><img src="https://img.shields.io/badge/version-v1.5.0-0ac8b9" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/open%20source-MIT-0b1220" alt="Open source, licence MIT"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0b1220" alt="Windows 10 et 11">
  <img src="https://img.shields.io/badge/installation-aucune-0b1220" alt="Aucune installation">
  <img src="https://img.shields.io/badge/prix-gratuit-0b1220" alt="Gratuit">
</p>

<br>

<table align="center">
  <tr>
    <td align="center"><img src="docs/salon.jpg" width="230" alt="Choix du mode et des rôles"><br><sub><b>Mode de jeu et rôles</b></sub></td>
    <td align="center"><img src="docs/partie-trouvee.jpg" width="230" alt="Partie trouvée"><br><sub><b>Partie trouvée</b></sub></td>
    <td align="center"><img src="docs/ban.jpg" width="230" alt="Bannir un champion"><br><sub><b>Ban</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/choix.jpg" width="230" alt="Choisir son champion"><br><sub><b>Choix du champion</b></sub></td>
    <td align="center"><img src="docs/composition.jpg" width="230" alt="Composition finale"><br><sub><b>Composition finale</b></sub></td>
    <td align="center"><img src="docs/accueil.jpg" width="230" alt="Lancer League à distance"><br><sub><b>Lancer League à distance</b></sub></td>
  </tr>
</table>

---

## ✨ Ce que tu peux faire depuis ton téléphone

| | Fonction |
| :---: | --- |
| 🚀 | **Lancer League** à distance, même si le Riot Client est fermé, sans cliquer sur « Jouer » |
| 🎮 | **Choisir le mode de jeu** et tes **deux rôles** |
| 🔎 | **Lancer ou annuler la recherche**, avec le chrono et le temps estimé |
| ✅ | **Accepter la partie trouvée** : un bip (et une vibration sur Android) te prévient, et LoLPick garde l'écran du téléphone allumé pendant la recherche |
| 🚫 | **Bannir** n'importe quel champion pas encore banni |
| 🔒 | **Choisir ton champion** : recherche par nom, **filtre par poste**, seuls les champions jouables sont proposés. Appui long pour mettre un favori en tête |
| 👀 | **Suivre toute la sélection** en direct : bans, choix des deux équipes, intentions des alliés, minuteur |
| ✨ | Changer tes **sorts d'invocateur**, utiliser le **banc et la relance** en ARAM |
| 🔁 | **Rejouer** en un appui |

Prépare ton ban ou ton champion à l'avance : LoLPick le survole dès que ton tour arrive, il ne reste qu'à valider.

## 🚀 Démarrer

1. **[Télécharge `LoLPick.exe`](https://github.com/ImSoToxicc/LoLPick-releases/releases/latest/download/LoLPick.exe)** et double-clique dessus. Rien à installer, pas de compte.
2. Une petite fenêtre s'ouvre sur le PC. **Scanne son QR code** avec l'appareil photo de ton téléphone, sur le **même Wi-Fi** que le PC.
3. **C'est prêt.** Lance League depuis le téléphone (ou comme d'habitude) : LoLPick s'y connecte tout seul.

> [!TIP]
> Le téléphone te propose ensuite l'adresse **`lolpick.local:8787`**. Ajoute-la à ton écran d'accueil : elle reste valable quand ta box change l'adresse du PC.

<p align="center">
  <img src="docs/fenetre-pc.png" width="420" alt="Fenêtre LoLPick sur le PC">
  <br><sub>La fenêtre sur le PC : état de League, QR code et téléphones connectés</sub>
</p>

Fermer la fenêtre ne coupe pas LoLPick : il reste dans la zone de notification, à côté de l'horloge (sous Windows 11, parfois derrière la flèche `^`). Clic sur l'icône pour rouvrir, clic droit → *Quitter LoLPick* pour l'arrêter. Pour lancer le jeu à distance, coche « Rester connecté » dans le Riot Client.

## 🔍 Open source, et vérifiable

**Tout est dans ce dépôt.** Pas de compte, pas de publicité, pas de télémétrie : le code de LoLPick ne fait aucune requête sur Internet. Il ne parle qu'aux clients League et Riot de ton PC et aux appareils de ton réseau local.

**Le téléchargement est construit à partir de ce code, en public.** Les versions ne sont pas compilées sur l'ordinateur de quelqu'un : [GitHub Actions](.github/workflows/release.yml) construit `LoLPick.exe` à partir du code étiqueté et signe une [attestation de provenance](https://docs.github.com/fr/actions/security-for-github-actions/using-artifact-attestations). Avec [GitHub CLI](https://cli.github.com), tu peux vérifier que le fichier téléchargé vient bien d'ici :

```powershell
gh attestation verify LoLPick.exe --repo ImSoToxicc/LoLPick-releases
```

GitHub affiche aussi le SHA-256 de chaque fichier publié, à comparer avec `Get-FileHash LoLPick.exe`. Ou [compile-le toi-même](#-compiler-soi-même).

L'exe **n'est pas signé** (un certificat coûte cher) : Windows SmartScreen peut te prévenir au premier lancement : *Informations complémentaires* → *Exécuter quand même*.

### Ce que LoLPick fait sur ton PC

| | |
| --- | --- |
| Lit | le `lockfile` ou la ligne de commande du client League (port et mot de passe de son API locale), les métadonnées du Riot Client (dossiers d'installation) |
| Parle à | les clients League et Riot sur `127.0.0.1` |
| Écoute | le port 8787 (ou le suivant libre) pour ton réseau local, et le mDNS pour `lolpick.local` |
| Écrit | `%LOCALAPPDATA%\LoLPick` (réglage, journal, ses fichiers d'aide) et la clé de registre `HKCU\Software\Classes\AppUserModelId\LoLPick` (nom et icône des notifications) |
| Exécute | PowerShell (icône de notification, vérification du pare-feu), le Riot Client (seulement quand tu demandes à lancer League), une fenêtre WebView2 |
| Droits administrateur | seulement si tu cliques sur *Autoriser LoLPick* pour corriger une règle du pare-feu |

Il ne lit ni ne modifie la mémoire ou les fichiers du jeu.

### Sécurité

- **Pas de mot de passe, volontairement** : tout appareil du même réseau peut ouvrir la page et piloter le client. Très bien à la maison ; ne le laisse pas tourner sur un réseau partagé (Wi-Fi public, LAN party, colocation).
- **Réseau local uniquement** : les connexions venant d'autres adresses sont refusées, et la règle de pare-feu créée par LoLPick est limitée au sous-réseau local.
- **Un site web ne peut pas le piloter à ton insu** : les requêtes venant d'une autre origine sont refusées, la page ne peut pas être intégrée dans une autre, et seuls les noms d'hôte locaux sont acceptés (ce qui bloque le « DNS rebinding »).
- **Liste blanche** : seules les actions de [`server/actions.js`](server/actions.js) (plus le lancement de League) existent ; LoLPick n'est pas un proxy ouvert vers le client. L'arrêter, le recharger ou toucher au pare-feu n'est possible que depuis le PC.

Une faille ? [Ouvre un ticket](https://github.com/ImSoToxicc/LoLPick-releases/issues).

## 🛠️ Si ça bloque

<details>
<summary><b>« Windows a protégé votre ordinateur »</b></summary>

Clique sur **Informations complémentaires**, puis **Exécuter quand même**. Sous Windows 11, le **contrôle intelligent des applications**, s'il est activé, bloque complètement les programmes non signés.

</details>

<details>
<summary><b>Le téléphone n'arrive pas à se connecter</b></summary>

- Le téléphone doit être sur **le même Wi-Fi** que le PC : pas en 4G/5G, pas sur un Wi-Fi invité.
- Si la fenêtre LoLPick affiche un encadré **Pare-feu Windows**, clique sur **Autoriser LoLPick** et accepte la demande de Windows. La règle est liée à l'emplacement de l'exe : refais-la si tu déplaces le fichier.
- Si `lolpick.local` ne répond pas, utilise l'adresse en chiffres affichée dans la fenêtre. S'il y en a plusieurs (VPN, WSL…), survole l'adresse pour les voir et prends celle en `192.168.x.x`.
- Un antivirus avec son propre pare-feu peut bloquer LoLPick : autorise-le dans ses réglages.

</details>

<details>
<summary><b>Mon antivirus l'a mis en quarantaine</b></summary>

Certains antivirus se méfient de tout programme inconnu qui écoute sur le réseau. Restaure le fichier et ajoute une exception, après l'avoir vérifié comme indiqué plus haut.

</details>

<details>
<summary><b>Mettre à jour, et pourquoi ~90 Mo ?</b></summary>

Quitte LoLPick (clic droit sur son icône), remplace l'ancien `LoLPick.exe` par la [dernière version](https://github.com/ImSoToxicc/LoLPick-releases/releases/latest), relance-le. Ton réglage est conservé. La taille est presque entièrement le moteur Node.js embarqué dans le fichier, pour qu'il n'y ait rien d'autre à installer.

</details>

## 📋 Configuration requise

- **PC** : Windows 10 ou 11, 64 bits, avec le client League of Legends de Riot (les clients Garena / Tencent ne sont pas pris en charge).
- **Téléphone** : Android ou iPhone avec un navigateur récent.
- **Réseau** : PC et téléphone sur le même Wi-Fi / la même box.

## 🧑‍💻 Compiler soi-même

Il faut Windows, [Node.js](https://nodejs.org) 24 et [Rust](https://rustup.rs) (pour la fenêtre native ; sans lui, l'exe se rabat sur une fenêtre de navigateur).

```bash
npm ci
npm run demo     # client simulé (file, partie trouvée, sélection avec bots) : http://localhost:8787/
npm start        # vrai client, en console
npm run app      # comme l'exe : fenêtre PC + icône de notification
npm run build    # -> dist/LoLPick.exe
```

| Chemin | Rôle |
| --- | --- |
| `server/index.js` | serveur HTTP, état en direct (Server-Sent Events), proxy d'icônes en cache, mode application |
| `server/lcu.js` | trouve le client League, requêtes REST et WebSocket d'événements |
| `server/state.js` | état envoyé aux pages (salon, file, partie trouvée, sélection) |
| `server/actions.js` | actions autorisées depuis le téléphone |
| `server/launcher.js` | lance League via le Riot Client, ouvre la fenêtre PC |
| `server/lan.js`, `mdns.js` | contrôle du réseau local, `lolpick.local` |
| `server/firewall.js`, `tray.js`, `winpaths.js` | pare-feu Windows, icône de notification, chemins Windows/Riot |
| `server/mock.js` | client simulé du mode démo |
| `public/` | interface téléphone (`app.js`) et fenêtre PC (`pc.js`), sans framework |
| `native/window/` | fenêtre WebView2 sans cadre en Rust (tao + wry) |
| `scripts/` | compilation de l'exe et publication |

**Publier** (mainteneur) : augmenter `version` dans `package.json`, mettre à jour le badge de version des deux README, commiter, pousser, puis `npm run release -- notes.md`. Le script vérifie le dépôt, pousse l'étiquette, attend que GitHub Actions compile et publie, puis contrôle le téléchargement public.

Le code est commenté en anglais.

## 📄 Licence et crédits

[MIT](LICENSE). Construit avec [Node.js](https://nodejs.org), [ws](https://github.com/websockets/ws), [node-qrcode](https://github.com/soldair/node-qrcode), [multicast-dns](https://github.com/mafintosh/multicast-dns), [tao](https://github.com/tauri-apps/tao) et [wry](https://github.com/tauri-apps/wry), chacun sous sa propre licence.

Les icônes de poste de `public/app.js`, et les illustrations de champions et de sorts visibles sur les captures, appartiennent à Riot Games et ne sont **pas** couvertes par la licence MIT.

LoLPick utilise l'API locale du client League, que Riot ne prend pas officiellement en charge pour les outils tiers : utilisation à tes risques.

---

<p align="center"><sub>LoLPick n'est ni approuvé ni soutenu par Riot Games et ne reflète pas les opinions de Riot Games ni de quiconque officiellement impliqué dans la production ou la gestion de League of Legends. League of Legends et Riot Games sont des marques déposées de Riot Games, Inc.</sub></p>
