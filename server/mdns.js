// Fixed name on the local network: answers mDNS queries for "lolpick.local" with the PC's current
// IP address. http://lolpick.local:<port> survives IP changes (router DHCP), on iPhone and on most
// recent Android phones. The IP address remains the fallback.
import makeMdns from 'multicast-dns';
import { lanInterfaces, sameSubnet } from './lan.js';

export const MDNS_NAME = 'lolpick.local';

function ipv4ForRemote(remoteAddress) {
  const all = lanInterfaces();
  // Answer for the asker's network (same subnet), otherwise every address.
  const same = all.filter((i) => sameSubnet(i, remoteAddress));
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
