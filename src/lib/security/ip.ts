// IP address classification for the SSRF guard. Unparseable input is blocked (fail closed).

export type HostLiteral = { kind: 'ipv4' | 'ipv6' | 'name'; value: string };

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function parseIpv4(ip: string): number[] | null {
  const m = IPV4_RE.exec(ip);
  if (!m) return null;
  const parts: number[] = [];
  for (let i = 1; i <= 4; i++) {
    const s = m[i]!;
    if (s.length > 1 && s.startsWith('0')) return null; // ambiguous octal form
    const n = Number(s);
    if (n > 255) return null;
    parts.push(n);
  }
  return parts;
}

function parseHexGroup(s: string): number | null {
  if (!/^[0-9a-fA-F]{1,4}$/.test(s)) return null;
  return parseInt(s, 16);
}

/** Returns 8 sixteen-bit groups, or null when unparseable. */
function parseIpv6(ip: string): number[] | null {
  if (ip.length === 0 || ip.length > 45) return null;
  let s = ip;
  const tailGroups: number[] = [];
  const lastColon = s.lastIndexOf(':');
  if (lastColon === -1) return null;
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    tailGroups.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
    s = s.slice(0, lastColon + 1) + '0:0'; // placeholder groups, replaced below
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const g of part.split(':')) {
      const n = parseHexGroup(g);
      if (n === null) return null;
      out.push(n);
    }
    return out;
  };
  const head = toGroups(halves[0]!);
  if (!head) return null;
  let groups: number[];
  if (halves.length === 2) {
    const rest = toGroups(halves[1]!);
    if (!rest) return null;
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null;
    groups = [...head, ...new Array<number>(missing).fill(0), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  if (tailGroups.length === 2) {
    groups[6] = tailGroups[0]!;
    groups[7] = tailGroups[1]!;
  }
  return groups;
}

function isBlockedIpv4(o: number[]): boolean {
  const [a, b, c] = o as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0/24
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15
  if (a >= 224) return true; // 224/4 multicast and 240/4 reserved
  return false;
}

export function isBlockedAddress(ip: string): boolean {
  if (typeof ip !== 'string') return true;
  let s = ip.trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);

  if (!s.includes(':')) {
    const v4 = parseIpv4(s);
    return v4 ? isBlockedIpv4(v4) : true;
  }

  const g = parseIpv6(s);
  if (!g) return true;

  // IPv4-mapped: ::ffff:a.b.c.d
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    const w6 = g[6]!;
    const w7 = g[7]!;
    return isBlockedIpv4([w6 >> 8, w6 & 0xff, w7 >> 8, w7 & 0xff]);
  }

  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  const first = g[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8
  return false;
}

/**
 * Classifies a URL host. Bracketed IPv6 is unwrapped. Numeric hosts that are not a
 * strict dotted quad (decimal, hex, octal, short forms) are reported as `ipv4` so that
 * `isBlockedAddress` rejects them instead of treating them as resolvable names.
 */
export function parseHostLiteral(host: string): HostLiteral {
  let h = host.trim();
  if (h.startsWith('[') && h.endsWith(']')) {
    return { kind: 'ipv6', value: h.slice(1, -1).toLowerCase() };
  }
  if (h.includes(':')) return { kind: 'ipv6', value: h.toLowerCase() };
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (parseIpv4(h)) return { kind: 'ipv4', value: h };
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i.test(h)) {
    return { kind: 'ipv4', value: h };
  }
  return { kind: 'name', value: h.toLowerCase() };
}
