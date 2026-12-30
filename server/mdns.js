// Fixed name on the local network: answers mDNS queries for "lolpick.local" with the PC's current
// IP address. http://lolpick.local:<port> survives IP changes (router DHCP), on iPhone and on most
// recent Android phones. The IP address remains the fallback.
// Two PCs running LoLPick at home would both answer, and a phone could drive the wrong one: the
// one with the lowest address keeps the name, the other stops answering and shows its IP only.
import makeMdns from 'multicast-dns';
import { lanInterfaces, sameSubnet } from './lan.js';

export const MDNS_NAME = 'lolpick.local';

function ipv4ForRemote(remoteAddress) {
  const all = lanInterfaces();
  // Answer for the asker's network (same subnet), otherwise every address.
  const same = all.filter((i) => sameSubnet(i, remoteAddress));
  return (same.length ? same : all).map((i) => i.address);
}

const CHECK_MS = 30000;
const toNumber = (ip) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0);

// onOwner(true | false): whether lolpick.local leads to this PC.
export function startMdns({ log = () => {}, onOwner = () => {} } = {}) {
  let rivalAt = -Infinity; // last time another PC with priority answered for the name
  let owner = null;
  const setOwner = (mine) => {
    if (mine === owner) return;
    owner = mine;
    log(mine ? `[mdns] ${MDNS_NAME} annoncé` : `[mdns] ${MDNS_NAME} déjà utilisé par un autre PC du réseau`);
    onOwner(mine);
  };
  let mdns;
  try {
    mdns = makeMdns({ reuseAddr: true });
  } catch (e) {
    log(`[mdns] indisponible : ${e.message}`);
    return null;
  }
  mdns.on('error', (e) => log(`[mdns] ${e.message}`));
  mdns.on('warning', (e) => log(`[mdns] ${e.message}`));
  // Ask for the name regularly: the answers show whether another PC uses it.
  const check = () => {
    mdns.query(MDNS_NAME, 'A');
    setTimeout(() => setOwner(performance.now() - rivalAt > CHECK_MS * 2.5), 1500);
  };
  mdns.on('ready', () => {
    check();
    setInterval(check, CHECK_MS);
  });
  mdns.on('response', (res) => {
    const mine = lanInterfaces();
    for (const a of [...(res.answers || []), ...(res.additionals || [])]) {
      if (a.type !== 'A' || a.name?.toLowerCase() !== MDNS_NAME || mine.some((i) => i.address === a.data)) continue;
      const here = mine.find((i) => sameSubnet(i, a.data));
      if (here && toNumber(a.data) < toNumber(here.address)) {
        rivalAt = performance.now();
        if (owner) setOwner(false);
      }
    }
  });
  mdns.on('query', (query, rinfo) => {
    if (!owner) return;
    const asked = (query.questions || []).some((q) => q.name?.toLowerCase() === MDNS_NAME && (q.type === 'A' || q.type === 'ANY'));
    if (!asked) return;
    const answers = ipv4ForRemote(rinfo?.address).map((ip) => ({ name: MDNS_NAME, type: 'A', ttl: 120, flush: true, data: ip }));
    if (answers.length) mdns.respond({ answers });
  });
  return mdns;
}
