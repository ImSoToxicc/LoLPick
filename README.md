# LoLPick

Télécommande mobile du client League of Legends. `LoLPick.exe` tourne sur le PC, lit l'API locale du client (LCU) et sert une page adaptée au téléphone, accessible depuis le même Wi-Fi.

**Sur le PC**, une petite fenêtre indique si League est lancé et connecté (avec ton pseudo et l'étape en cours), permet de **lancer League**, affiche le **QR code** et l'adresse pour le téléphone, et le nombre de téléphones connectés. L'interface de pilotage n'est accessible que depuis le téléphone : sur le PC, `http://localhost:8787/` renvoie vers cette fenêtre (sauf avec `npm start` / `npm run demo`, pour développer).

**Sur le téléphone** :

- **lancer League** à distance s'il est fermé ;
- choisir le mode de jeu et ses **2 rôles** (icônes officielles du client) ;
- **lancer / annuler** la recherche (chrono + temps estimé) ; l'écran du téléphone reste allumé de la recherche à la fin de la champ select (vidéo noire muette en boucle : l'API Wake Lock exige HTTPS), pour ne pas rater la partie trouvée ;
- **accepter / refuser** la partie trouvée (vibration + bip) ;
- suivre **toute la champ select** : phase, minuteur, bans des deux équipes, picks, survols, intentions des alliés, rôles, sorts ;
- **bannir** et **choisir** un champion (recherche, filtre par poste comme dans le client, favoris en tête de liste par appui long). Un ban / pick préparé à l'avance est survolé automatiquement quand ton tour arrive. Ban : tout champion pas encore banni. Pick : ni banni, ni déjà pris, et possédé (la rotation gratuite n'est proposée qu'hors classée) ;
- changer ses **sorts d'invocateur** ; banc et relance en ARAM ;
- **Rejouer** en fin de partie.

## Utiliser

1. Récupère `LoLPick.exe` (dépôt public de téléchargement [ImSoToxicc/LoLPick-releases](https://github.com/ImSoToxicc/LoLPick-releases/releases/latest), ou `npm run build` → `dist\LoLPick.exe`) et double-clique dessus. Un seul fichier, rien à installer : il peut être copié sur une clé USB ou un autre PC Windows.
2. La fenêtre LoLPick s'ouvre. Sur le téléphone (même Wi-Fi), scanne le QR code ou tape l'adresse affichée, du type `http://192.168.1.20:8787`. C'est tout : pas de compte, pas de code.
   - Si la fenêtre affiche un encadré **Pare-feu Windows**, clique sur *Autoriser LoLPick* (Windows demande les droits administrateur) : sans ça le téléphone ne peut pas joindre le PC.
   - Le téléphone propose ensuite de passer sur **`http://lolpick.local:8787`** : c'est ce lien qu'il faut mettre en favori / sur l'écran d'accueil, il reste valable quand la box change l'adresse IP du PC.
3. Lance League depuis la fenêtre, depuis le téléphone, ou normalement : LoLPick s'y connecte tout seul.

**Fermer la fenêtre ne coupe pas LoLPick** : il reste dans la zone de notification de la barre des tâches (icône LoLPick, à côté de l'horloge ; sous Windows 11 elle peut être cachée derrière la flèche `^`, glisse-la dans la barre pour l'avoir toujours visible). Le téléphone continue de fonctionner.

- **clic** sur l'icône : ouvre la fenêtre (ou la ramène devant) ;
- **clic droit** → *Ouvrir LoLPick*, *Recharger* (relance complète de l'application en cas de souci : reconnexion au client, nouvelle fenêtre), *Quitter LoLPick* (arrêt complet ; le téléphone ne peut plus piloter).

Relancer l'exe alors qu'il tourne déjà rouvre simplement sa fenêtre. Le bouton *Quitter LoLPick* de la fenêtre arrête aussi tout.

Bon à savoir :

- Lancer League passe par le Riot Client, sans avoir à cliquer sur *Jouer* : qu'il soit fermé, en arrière-plan ou ouvert, LoLPick le démarre puis lui demande de lancer League. Il faut que la connexion au Riot Client soit mémorisée (« Rester connecté »).
- Taille : ~89 Mo, presque entièrement le moteur Node.js embarqué.

## Compatibilité

**PC** : Windows 10 ou 11, 64 bits (x64, ou ARM via l'émulation de Windows 11). Rien à installer : Node.js est embarqué dans l'exe ; l'icône de notification et la vérification du pare-feu utilisent Windows PowerShell 5.1, présent sur tout Windows 10/11.

Ce qui s'adapte tout seul au PC :

| Point | Comment |
| --- | --- |
| Dossier de League (C:, D:, autre disque, dossier perso) | lu dans les métadonnées du Riot Client (`C:\ProgramData\Riot Games`), sinon emplacements par défaut, sinon ligne de commande du client en cours |
| Lancement de League | chemin du Riot Client lu dans `RiotClientInstalls.json` (sinon emplacements par défaut), puis demande de lancement à son API locale (identifiants lus dans son `lockfile`, `%LOCALAPPDATA%\Riot Games\Riot Client\Config`) |
| Fenêtre PC | fenêtre native sans cadre (WebView2, présent sur Windows 10/11) avec sa propre barre de titre ; si WebView2 manque : Edge, Chrome, Brave ou Vivaldi en mode application, à défaut un onglet du navigateur par défaut |
| Pare-feu Windows | vérifié à chaque ouverture de la fenêtre ; bouton *Autoriser LoLPick* si le téléphone risque d'être bloqué (Wi-Fi classé « Public », clic sur *Annuler* à la 1re demande…) |
| Adresse IP du PC qui change | nom fixe `lolpick.local` annoncé sur le réseau (mDNS) ; l'adresse IP reste l'accès de secours |
| Port 8787 déjà pris | LoLPick prend le suivant libre |
| Petit écran, mise à l'échelle 125-150 % | fenêtre compacte (420×700) qui défile au besoin |
| Langue du client | noms de champions, sorts et files lus dans le client, dans sa langue |

**Téléphone** : n'importe quel navigateur récent (Chrome Android, Safari iPhone, Samsung Internet, Firefox). `lolpick.local` marche sur iPhone et la plupart des Android récents ; sinon l'adresse IP reste utilisable.

**Limites connues** :

- L'exe n'est pas signé numériquement. Sur un PC où il a été téléchargé, SmartScreen affiche « Windows a protégé votre ordinateur » : *Informations complémentaires* → *Exécuter quand même*. Si le **contrôle intelligent des applications** (Smart App Control, Windows 11) est actif, il bloque les exe non signés : il faut le désactiver, ou signer l'exe avec un certificat de signature de code. Un antivirus peut aussi le mettre en quarantaine par prudence (programme inconnu qui écoute sur le réseau) : il faut alors l'autoriser.
- Le téléphone doit être sur le même réseau local que le PC : pas en 4G/5G, pas sur un Wi-Fi invité isolé.
- Seul le client Riot est pris en charge (pas les clients Garena / Tencent).

## Accès et sécurité

L'accès est **libre sur le réseau local** : tout appareil connecté au même réseau que le PC peut ouvrir la page et piloter le client (file, ready check, champ select, lancement du jeu). C'est voulu pour un accès rapide depuis le téléphone à la maison ; évite de laisser LoLPick tourner sur un réseau partagé (Wi-Fi public, colocation, LAN party). Rien n'est exposé sur Internet.

Le reste est limité : seules les actions listées dans `server/actions.js` (plus « lancer League ») sont possibles, ce n'est pas un proxy ouvert vers le client ; arrêter LoLPick, recharger ou modifier le pare-feu n'est possible que depuis le PC lui-même.

Un site web ouvert dans un navigateur (sur le PC ou le téléphone) ne peut pas piloter LoLPick à ta place : les actions venant d'une autre page que celles de LoLPick sont refusées (en-tête `Origin`), et seuls les noms d'hôte locaux sont acceptés (adresse IP, `localhost`, `*.local`, nom du PC), ce qui bloque le « DNS rebinding ».

Configuration et journal dans `%LOCALAPPDATA%\LoLPick` :

| Fichier / clé | Rôle |
| --- | --- |
| `config.json` → `port` | port HTTP (8787 ; si occupé, LoLPick prend le suivant) |
| `lolpick.log`, `lolpick.prev.log` | journal de la session en cours et de la précédente (actions du téléphone avec leur résultat, erreurs) |
| `bin\` | fenêtre native (`lolpick-window.exe`) et icône, extraites de l'exe |
| `webview2\`, `window\` | données de la fenêtre (WebView2 / navigateur de secours) |
| `tray.ps1`, `firewall-fix.ps1` | scripts PowerShell de l'icône de notification et de la correction du pare-feu (réécrits à chaque usage) |
| Registre : `HKCU\Software\Classes\AppUserModelId\LoLPick` | nom et icône des notifications Windows de LoLPick (sinon elles s'afficheraient au nom de « Windows PowerShell ») |

## Si le téléphone n'arrive pas à se connecter

- Vérifie qu'il est sur le même Wi-Fi que le PC (pas en 4G/5G, pas sur un Wi-Fi invité isolé).
- Pare-feu Windows : au premier lancement, Windows demande d'autoriser LoLPick ; accepte (coche aussi « réseaux publics » si ton Wi-Fi est classé public). Si c'est raté, la fenêtre LoLPick affiche un bouton *Autoriser LoLPick* qui corrige la règle. Si l'exe a été déplacé, la règle est à refaire (elle est liée à son emplacement).
- Un antivirus avec son propre pare-feu (Norton, Kaspersky, Bitdefender…) peut aussi bloquer : autorise LoLPick dans ses réglages.
- `lolpick.local` ne répond pas : utilise l'adresse IP affichée dans la fenêtre (ou rescanne le QR code).
- Plusieurs adresses possibles (VPN, WSL…) : survole l'adresse dans la fenêtre pour les voir toutes ; prends celle en `192.168.x.x`.

## Développer

Prérequis : Node.js 22 ou plus, Windows ; Rust (`cargo`) pour compiler la fenêtre native (sans lui, l'exe utilise le navigateur de secours).

```bash
npm install
npm run demo     # client simulé (file, ready check, champ select avec bots) : http://localhost:8787/
npm start        # vrai client, en console (QR code dans le terminal)
npm run app      # comme l'exe : fenêtre PC + icône de notification
npm run build    # -> dist/LoLPick.exe
npm run release -- notes-public.md [notes-privé.md]   # publie la version de package.json
```

**Publier une version** : augmenter `version` dans `package.json`, `npm run build`, commiter et pousser, puis `npm run release`. Le script (`scripts/release.mjs`) refuse de publier si quelque chose cloche (modifications non commitées, `main` pas poussée, exe absent, d'une autre version ou plus ancien que le code, version déjà publiée). Il crée ensuite les deux releases (ce dépôt et [LoLPick-releases](https://github.com/ImSoToxicc/LoLPick-releases)), met à jour le badge de version du README public et vérifie, sans connexion, le lien de téléchargement et le badge. `npm run release -- --badge` ne fait que la mise à jour du badge et la vérification.

`npm run build` (`scripts/build-exe.mjs`) : bundle esbuild → blob [Single Executable Application](https://nodejs.org/api/single-executable-applications.html) de Node (interface `public/` embarquée) → copie de `node.exe` → icône et métadonnées (rcedit) → injection (postject) → passage en sous-système GUI pour ne pas ouvrir de console. Si `LoLPick.exe` est ouvert, quitte-le avant de recompiler.

### Code

- `server/index.js` : serveur HTTP, flux temps réel vers les pages (Server-Sent Events), proxy en cache des icônes du client, mode application (fenêtre, instance unique, icône de notification, rechargement).
- `server/lcu.js` : trouve le port et le mot de passe du client (`lockfile` du dossier League, sinon ligne de commande de `LeagueClientUx.exe`), requêtes REST en HTTPS local, WebSocket d'événements.
- `server/state.js` : état agrégé (phase, lobby, file, ready check, champ select), mis à jour par les événements du client avec un sondage de secours toutes les 2 s ; champions, sorts et files lus dans le client, dans sa langue.
- `server/actions.js` : actions autorisées depuis le téléphone (liste blanche).
- `server/launcher.js` : lancement de League via le Riot Client (et son API locale si les arguments de lancement sont ignorés), ouverture de la fenêtre PC (fenêtre native ou navigateur de secours).
- `native/window/` : fenêtre sans cadre en Rust (tao + wry, les briques de Tauri) : WebView2 + barre de titre dessinée par la page (`window.ipc`). Compilée par `npm run build` et embarquée dans l'exe (~0,5 Mo), extraite au lancement dans `%LOCALAPPDATA%\LoLPick\bin`.
- `server/tray.js` : icône de la zone de notification (script PowerShell WinForms lancé en arrière-plan, sans module natif).
- `server/firewall.js` : vérification des règles du pare-feu Windows pour l'exe, correction via une demande administrateur (UAC).
- `server/mdns.js` : annonce du nom fixe `lolpick.local` sur le réseau local.
- `server/winpaths.js` : chemins indépendants du PC (outils système, dossiers League et Riot Client).
- `server/mock.js` : client simulé du mode démo (démarre « fermé », le bouton « Lancer League » le connecte ; comme le vrai client, il ignore `…/complete`).
- `public/index.html`, `app.js`, `app.css` : interface téléphone. `public/pc.html`, `pc.js` : fenêtre PC.
- `assets/icon.ico` : icône de l'exe.

Endpoints LCU utilisés : `/lol-gameflow/v1/*`, `/lol-lobby/v2/lobby*` (création, rôles, recherche, play-again), `/lol-matchmaking/v1/search`, `/lol-matchmaking/v1/ready-check/{accept,decline}`, `/lol-champ-select/v1/session*` (actions, my-selection, banc, relance), `/lol-champ-select/v1/pickable-champion-ids`, `/lol-champions/v1/owned-champions-minimal`, `/lol-perks/v1/recommended-champion-positions` (postes du filtre par rôle), `/lol-game-data/assets/*`, `/lol-game-queues/v1/queues`, `/lol-summoner/v1/*`.

Verrouillage (ban / pick) : le client répond 204 à `POST …/actions/{id}/complete` sans rien verrouiller ; LoLPick utilise `PATCH …/actions/{id}` avec `completed: true` et vérifie l'action ensuite.

API du Riot Client (lancement) : `GET /rso-auth/v1/authorization` (prêt et connecté), `POST /product-launcher/v1/products/league_of_legends/patchlines/live` (bouton *Jouer*).

---

LoLPick n'est ni approuvé ni soutenu par Riot Games et ne reflète pas les opinions de Riot Games ni de quiconque officiellement impliqué dans la production ou la gestion de League of Legends. League of Legends et Riot Games sont des marques déposées de Riot Games, Inc.
