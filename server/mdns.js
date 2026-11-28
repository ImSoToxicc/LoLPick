// Nom fixe sur le réseau local : répond aux requêtes mDNS pour « lolpick.local » avec l'adresse IP
// actuelle du PC. Le lien http://lolpick.local:<port> survit aux changements d'IP (DHCP du routeur),
// sur iPhone et sur la plupart des Android récents. L'adresse IP reste l'accès de secours.
import os from 'node:os';
import makeMdns from 'multicast-dns';

export const MDNS_NAME = 'lolpick.local';

function ipv4ForRemote(remoteAddress) {
  const all = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) all.push(i);
  }
  // Réponse adaptée au réseau du demandeur (même sous-réseau), sinon toutes les adresses.
  const same = all.filter((i) => {
    if (!remoteAddress || !i.netmask) return false;
    const toInt = (a) => a.split('.').reduce((n, x) => (n << 8) + Number(x), 0) >>> 0;
    const mask = toInt(i.netmask);
    return (toInt(i.address) & mask) === (toInt(remoteAddress) & mask);
  });
  return (same.length ? same : all).map((i) => i.address);
}

export function startMdns({ log = () => {} } = {}) {
  let mdns;
  try {
    mdns = makeMdns({ reuseAddr: true });
  } catch (e) {
    log(`[mdns] indisponible : ${e.message}`);
    return null;
  }
  mdns.on('error', (e) => log(`[mdns] ${e.message}`));
  mdns.on('warning', (e) => log(`[mdns] ${e.message}`));
  mdns.on('ready', () => log(`[mdns] ${MDNS_NAME} annoncé`));
  mdns.on('query', (query, rinfo) => {
    const asked = (query.questions || []).some((q) => q.name?.toLowerCase() === MDNS_NAME && (q.type === 'A' || q.type === 'ANY'));
    if (!asked) return;
    const answers = ipv4ForRemote(rinfo?.address).map((ip) => ({ name: MDNS_NAME, type: 'A', ttl: 120, flush: true, data: ip }));
    if (answers.length) mdns.respond({ answers });
  });
  return mdns;
}
