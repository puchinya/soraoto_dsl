/** The network an address belongs to. A home has one IPv4 address, but a whole /64 of IPv6. */
export function network(ip: string) {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::"), a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return all.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(":");
}
