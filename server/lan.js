// Helpers about the local network: this PC's IPv4 interfaces and "is this address on our LAN?".
import os from 'node:os';

// Usable IPv4 interfaces (no loopback, no self-assigned 169.254.x.x address).
export function lanInterfaces() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) out.push({ name, address: i.address, netmask: i.netmask });
    }
  }
  return out;
}

const toInt = (a) => a.split('.').reduce((n, x) => (n << 8) + Number(x), 0) >>> 0;

export function sameSubnet(iface, address) {
  if (!address || !iface.netmask) return false;
  const mask = toInt(iface.netmask);
  return (toInt(iface.address) & mask) === (toInt(address) & mask);
}

// Loopback, private ranges, link-local and carrier-grade NAT (used by VPNs such as Tailscale).
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];

// LoLPick has no password: it must only answer the local network, even if the PC has a public
// address (direct modem connection). A public address is accepted only when it shares a subnet
// with one of the PC's interfaces (some campus or company networks).
export function isLanAddress(remoteAddress) {
  const a = String(remoteAddress || '').replace(/^::ffff:/, '');
  if (a === '::1' || PRIVATE.some((re) => re.test(a))) return true;
  return /^[\d.]+$/.test(a) && lanInterfaces().some((i) => sameSubnet(i, a));
}
