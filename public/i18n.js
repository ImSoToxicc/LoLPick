// French / English. The texts in the code are the French ones; EN gives their translation.
// Champion, spell, rune, skin and queue names come from the League client, in its own language.
const saved = localStorage.getItem('lolpick.lang');
export const lang = saved === 'fr' || saved === 'en' ? saved : (navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';

// t('Temps estimé {0}', '1:30'): translates, then fills in the {n}.
export function t(text, ...values) {
  let out = text;
  if (lang === 'en') {
    out = EN[text];
    if (out === undefined) {
      const rule = PATTERNS.find(([re]) => re.test(text));
      out = rule ? text.replace(rule[0], rule[1]) : text;
    }
  }
  if (lang === 'fr') out = out.replace(/ ([:!?;])/g, '\u00a0$1'); // never alone at the start of a line
  return out.replace(/\{(\d)\}/g, (_, i) => values[i] ?? '');
}

// Fixed texts of the page: every element marked data-i18n, and its title and aria-label.
export function translatePage() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) {
    if (!el.children.length && el.textContent.trim()) el.textContent = t(el.textContent.trim().replace(/\s+/g, ' '));
    for (const name of ['title', 'aria-label']) if (el.hasAttribute(name)) el.setAttribute(name, t(el.getAttribute(name)));
  }
}

// Button showing the other language.
export function setupLangButton(btn) {
  const other = lang === 'fr' ? 'en' : 'fr';
  btn.textContent = other.toUpperCase();
  btn.title = other === 'en' ? 'English' : 'Français';
  btn.setAttribute('aria-label', btn.title);
  btn.addEventListener('click', () => {
    localStorage.setItem('lolpick.lang', other);
    location.reload();
  });
}

// Server messages with a variable part.
const PATTERNS = [
  [/^Client League : /, 'League client: '],
  [/^(\w+) invalide$/, 'invalid $1'],
  [/^Erreur (\d+)$/, 'Error $1'],
  [/^Échec : /, 'Failed: '],
];

const EN = {
  // Queues, maps, roles
  'Classée Solo/Duo': 'Ranked Solo/Duo',
  'Classée Flex': 'Ranked Flex',
  'Normale (draft)': 'Normal (Draft)',
  'Partie rapide': 'Quickplay',
  ARAM: 'ARAM',
  "Faille de l'invocateur": "Summoner's Rift",
  'Abîme hurlant': 'Howling Abyss',
  Arène: 'Arena',
  'File {0}': 'Queue {0}',
  Haut: 'Top',
  Jungle: 'Jungle',
  Milieu: 'Mid',
  Bas: 'Bot',
  Support: 'Support',
  Remplissage: 'Fill',

  // Connection, launching
  'Le PC ne répond pas : vérifie le Wi-Fi et réessaie': 'The PC is not responding: check the Wi-Fi and try again',
  'Connexion au PC perdue': 'Connection to the PC lost',
  'Vérifie que LoLPick tourne toujours sur le PC et que le téléphone est sur le même Wi-Fi.': 'Check that LoLPick is still running on the PC and that the phone is on the same Wi-Fi.',
  'Connexion au PC perdue — reconnexion…': 'Connection to the PC lost — reconnecting…',
  'Client League connecté': 'League client connected',
  'Client League non détecté': 'League client not detected',
  'Chargement…': 'Loading…',
  'Lancement de League…': 'Starting League…',
  'Le client démarre sur le PC.': 'The client is starting on the PC.',
  "League n'est pas lancé": 'League is not running',
  'Lance le client à distance, ou démarre-le sur le PC : cette page se connectera automatiquement.': 'Launch the client remotely, or start it on the PC: this page will connect by itself.',
  'Riot Client introuvable sur le PC : lance League à la main, cette page se connectera automatiquement.': 'Riot Client not found on the PC: start League yourself, this page will connect by itself.',
  'Lancer League of Legends': 'Launch League of Legends',

  // Home
  'Lien permanent': 'Permanent link',
  "Ce téléphone utilise l'adresse IP du PC, qui peut changer (redémarrage de la box). Passe sur lolpick.local puis ajoute-le à tes favoris ou à l'écran d'accueil : il restera valable.":
    "This phone uses the PC's IP address, which may change (router restart). Switch to lolpick.local and add it to your bookmarks or home screen: it will stay valid.",
  'Utiliser lolpick.local': 'Use lolpick.local',
  'Plus tard': 'Later',
  'Mode de jeu': 'Game mode',
  'Autres modes ({0})': 'Other modes ({0})',
  Classée: 'Ranked',
  Rôles: 'Roles',
  Principal: 'Primary',
  Secondaire: 'Secondary',
  Groupe: 'Party',
  Joueur: 'Player',
  chef: 'leader',
  'Inviter un ami': 'Invite a friend',
  'Choisis un mode de jeu': 'Choose a game mode',
  'Seul le chef du groupe choisit le mode et lance la file': 'Only the party leader chooses the mode and starts the queue',
  'Choisis tes deux rôles': 'Choose your two roles',
  'Restriction : {0}': 'Restriction: {0}',
  'Quitter le lobby': 'Leave the lobby',
  'Lancer la recherche': 'Find match',

  // Invitations
  '{0} t’invite': '{0} invites you',
  'Un ami': 'A friend',
  Rejoindre: 'Join',
  Refuser: 'Decline',
  'Tu ne peux pas rejoindre ce mode de jeu': 'You cannot join this game mode',
  'Aucun ami en ligne dans le client League.': 'No friend online in the League client.',
  Inviter: 'Invite',
  'Invité ✓': 'Invited ✓',
  occupé: 'busy',

  // Queue, ready check
  'Annuler la recherche': 'Cancel search',
  'Temps estimé {0}': 'Estimated time {0}',
  'File basse priorité : {0}': 'Low priority queue: {0}',
  'Écran maintenu allumé jusqu’à la partie': 'Screen kept on until the game',
  'Touche l’écran pour le garder allumé pendant la recherche': 'Tap the screen to keep it on while searching',
  'Partie trouvée': 'Match found',
  Accepter: 'Accept',
  '✓ Acceptée — en attente des autres joueurs…': '✓ Accepted — waiting for the other players…',
  '✕ Partie refusée': '✕ Match declined',

  // Champion select
  Déclaration: 'Declaration',
  'Bans & choix': 'Bans & picks',
  Finalisation: 'Finalization',
  Lancement: 'Starting',
  Toi: 'You',
  Allié: 'Ally',
  Adversaire: 'Opponent',
  '{0} (prévu)': '{0} (planned)',
  'Bannit…': 'Banning…',
  'Choisit…': 'Picking…',
  'Rechercher un champion…': 'Search for a champion…',
  'À toi de bannir !': 'Your turn to ban!',
  'À toi de choisir !': 'Your turn to pick!',
  'Déclare ton champion': 'Declare your champion',
  'Composition finale': 'Final composition',
  'Phase de bans…': 'Ban phase…',
  'Ton équipe choisit…': 'Your team is picking…',
  "L'équipe adverse choisit…": 'The enemy team is picking…',
  'Ton équipe': 'Your team',
  Adversaires: 'Opponents',
  'Équipe cachée': 'Hidden team',
  'Sans rôle': 'No role',
  verrouillé: 'locked',
  Spectateur: 'Spectator',
  'Sort {0}': 'Spell {0}',
  'Bannir un champion': 'Ban a champion',
  'Préparer ton ban': 'Prepare your ban',
  'Choisir ton champion': 'Pick your champion',
  'Déclarer ton champion': 'Declare your champion',
  'Préparer ton choix': 'Prepare your pick',
  'Ban prévu : {0}': 'Planned ban: {0}',
  'Pick prévu : {0}': 'Planned pick: {0}',
  '{0} (indisponible)': '{0} (unavailable)',
  '{0} (survolé automatiquement à ton tour)': '{0} (hovered automatically on your turn)',
  Tous: 'All',
  'Chargement des champions…': 'Loading champions…',
  'Aucun champion trouvé': 'No champion found',
  'déjà banni': 'already banned',
  'déjà choisi': 'already picked',
  'non possédé': 'not owned',
  '{0} : {1}': '{0}: {1}',
  '{0} : {1}. Choisis un autre champion.': '{0}: {1}. Choose another champion.',
  'Touche un champion': 'Tap a champion',
  'Touche d’abord un champion dans la liste': 'Tap a champion in the list first',
  Ban: 'Ban',
  Choix: 'Pick',
  Bannir: 'Ban',
  Verrouiller: 'Lock in',
  'Bannissement…': 'Banning…',
  'Verrouillage…': 'Locking in…',
  '★ {0} ajouté aux favoris': '★ {0} added to favourites',
  '{0} retiré des favoris': '{0} removed from favourites',
  '★ {0} ajouté à tes bans habituels': '★ {0} added to your usual bans',
  '{0} retiré de tes bans habituels': '{0} removed from your usual bans',
  '★ Appui long sur un champion : tes favoris restent en tête ({0})': '★ Long press on a champion: your favourites stay at the top ({0})',
  '★ Appui long sur un champion : tes bans habituels restent en tête': '★ Long press on a champion: your usual bans stay at the top',
  'sans rôle': 'no role',
  "Sorts d'invocateur": 'Summoner spells',
  Runes: 'Runes',
  Skin: 'Skin',
  'Page de runes': 'Rune page',

  // Swaps
  Échanger: 'Swap',
  'Échanger avec {0}': 'Swap with {0}',
  'Échanger les champions': 'Swap champions',
  "Échanger l'ordre de choix": 'Swap pick order',
  'Échanger les rôles': 'Swap roles',
  '{0} veut échanger son champion avec toi': '{0} wants to swap champions with you',
  '{0} veut échanger son ordre de choix avec toi': '{0} wants to swap pick order with you',
  '{0} veut échanger son rôle avec toi': '{0} wants to swap roles with you',
  'Demande d’échange envoyée à {0}…': 'Swap request sent to {0}…',
  Annuler: 'Cancel',

  // In game, end of game
  'Lancement de la partie…': 'Starting the game…',
  'Partie en cours': 'Game in progress',
  'Bonne game !': 'Have a good game!',
  'Partie terminée': 'Game over',
  "Relance une recherche dans le même mode ou reviens à l'accueil.": 'Queue again in the same mode or go back to the home screen.',
  Rejouer: 'Play again',
  Accueil: 'Home',

  // Pairing sheet, top bar
  Connexion: 'Connection',
  'Connecter un téléphone': 'Connect a phone',
  'Ouvrir sur le téléphone': 'Open on your phone',
  "Scanne ce QR code avec l'appareil photo du téléphone (même Wi-Fi que le PC).": "Scan this QR code with your phone's camera (same Wi-Fi as the PC).",
  'Aucune adresse réseau local trouvée sur ce PC.': 'No local network address found on this PC.',
  Fermer: 'Close',

  // PC window
  Réduire: 'Minimize',
  'Fermer (LoLPick reste dans la zone de notification)': 'Close (LoLPick stays in the notification area)',
  'Nouvelle version': 'New version',
  'LoLPick {0} est disponible (tu as la {1}). LoLPick la télécharge, la vérifie puis redémarre.': 'LoLPick {0} is available (you have {1}). LoLPick downloads it, checks it, then restarts.',
  'Mettre à jour': 'Update',
  'Téléchargement… {0} %': 'Downloading… {0}%',
  'Installation…': 'Installing…',
  'Voir la page de téléchargement': 'See the download page',
  'LoLPick ne peut pas se remplacer dans ce dossier : télécharge la nouvelle version à la main.': 'LoLPick cannot replace itself in this folder: download the new version yourself.',
  'La mise à jour a échoué. Réessaie, ou télécharge-la à la main.': 'The update failed. Try again, or download it yourself.',
  'Pare-feu Windows': 'Windows Firewall',
  'Autoriser LoLPick': 'Allow LoLPick',
  Téléphone: 'Phone',
  "Scanne le QR code avec l'appareil photo du téléphone, ou tape l'adresse ci-dessous dans son navigateur.": "Scan the QR code with your phone's camera, or type the address below in its browser.",
  'Le téléphone doit être sur le même Wi-Fi que ce PC.': 'The phone must be on the same Wi-Fi as this PC.',
  Copier: 'Copy',
  'Démarrer LoLPick avec Windows (sans ouvrir cette fenêtre)': 'Start LoLPick with Windows (without opening this window)',
  'Le pilotage se fait depuis le téléphone.': 'Everything is controlled from the phone.',
  'Quitter LoLPick': 'Quit LoLPick',
  'Fermer cette fenêtre laisse LoLPick tourner dans la zone de notification de la barre des tâches (icône LoLPick) : clic dessus pour rouvrir, clic droit pour recharger ou quitter.':
    'Closing this window leaves LoLPick running in the notification area of the taskbar (LoLPick icon): click it to reopen, right-click to reload or quit.',
  'Accueil du client': 'Client home',
  'Dans le salon': 'In the lobby',
  'Recherche de partie…': 'Searching for a match…',
  'Partie trouvée !': 'Match found!',
  'Sélection des champions': 'Champion select',
  'Lancement de la partie': 'Starting the game',
  'En partie': 'In game',
  'Reconnexion à la partie': 'Reconnecting to the game',
  'Fin de partie': 'End of game',
  'LoLPick ne répond plus': 'LoLPick is not responding',
  Connecté: 'Connected',
  'Lancement…': 'Starting…',
  'En attente du client League': 'Waiting for the League client',
  'Non lancé': 'Not running',
  'Lancement en cours…': 'Starting…',
  'Riot Client introuvable sur ce PC.': 'Riot Client not found on this PC.',
  'Le client démarre…': 'The client is starting…',
  'Le jeu peut aussi être lancé depuis le téléphone.': 'The game can also be launched from the phone.',
  '{0} téléphone connecté': '{0} phone connected',
  '{0} téléphones connectés': '{0} phones connected',
  'Aucun téléphone connecté': 'No phone connected',
  'Mode démo': 'Demo mode',
  'Le pare-feu Windows bloque LoLPick : le téléphone ne pourra pas se connecter.': 'Windows Firewall is blocking LoLPick: the phone will not be able to connect.',
  "LoLPick n'est pas autorisé dans le pare-feu Windows : le téléphone risque de ne pas pouvoir se connecter.": 'LoLPick is not allowed in Windows Firewall: the phone may not be able to connect.',
  'Windows va demander les droits administrateur.': 'Windows will ask for administrator rights.',
  'Confirme la demande de Windows…': 'Confirm the Windows prompt…',
  'LoLPick est autorisé dans le pare-feu': 'LoLPick is allowed in the firewall',
  "La règle a été ajoutée mais Windows ne la voit pas encore active : réessaie ou vérifie l'antivirus.": 'The rule was added but Windows does not see it active yet: try again or check your antivirus.',
  'Aucun réseau local détecté': 'No local network detected',
  "Lien permanent (si l'IP change) : {0}": 'Permanent link (if the IP changes): {0}',
  'Lien copié': 'Link copied',
  'LoLPick est arrêté': 'LoLPick has stopped',
  'Tu peux fermer cette fenêtre.': 'You can close this window.',

  // Server messages
  'réservé au réseau local': 'local network only',
  'origine non autorisée': 'origin not allowed',
  'réservé au PC': 'only available on the PC',
  'trop de connexions': 'too many connections',
  'erreur interne': 'internal error',
  'action inconnue': 'unknown action',
  'rôle invalide': 'invalid role',
  'échange invalide': 'invalid swap',
  'aucun champion sélectionné': 'no champion selected',
  "League n'est pas lancé (ou pas encore connecté)": 'League is not running (or not connected yet)',
  'Le client League ne répond pas, réessaie': 'The League client is not responding, try again',
  'Le client League n’a pas verrouillé ce champion': 'The League client did not lock this champion in',
  'La sélection des champions est terminée ou annulée': 'Champion select is over or was cancelled',
  'Trop tard : le client League a terminé ce tour avec un autre choix': 'Too late: the League client ended this turn with another choice',
  'Cet ami n’est plus disponible, rouvre la liste': 'This friend is no longer available, reopen the list',
  'Cette invitation a expiré': 'This invitation has expired',
  'Riot Client introuvable sur ce PC': 'Riot Client not found on this PC',
  'Autorisation administrateur refusée': 'Administrator permission declined',
  'Windows a refusé le démarrage automatique': 'Windows refused the automatic start',
  'Le lancement a échoué. Regarde sur le PC, ou réessaie.': 'The launch failed. Check the PC, or try again.',
  'Le Riot Client attend ta connexion : identifie-toi sur le PC.': 'The Riot Client is waiting for you to sign in: do it on the PC.',
  'Le Riot Client ne répond pas. Regarde sur le PC, ou réessaie.': 'The Riot Client is not responding. Check the PC, or try again.',
  'Le Riot Client n’a pas lancé League (mise à jour en cours ?). Regarde sur le PC, ou réessaie.': 'The Riot Client did not start League (updating?). Check the PC, or try again.',
  'League met trop de temps à démarrer (mise à jour en cours ?). Regarde sur le PC, ou réessaie.': 'League is taking too long to start (updating?). Check the PC, or try again.',
};
