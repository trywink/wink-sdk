// The origin a party signs, from the cloud address it is configured with: the ASCII serialization of RFC 6454, section
// 6.2 (WHATWG URL's origin for http and https).
//
// One spelling per address, in both builds and for both schemes: the five rules of
// docs/SEALED-FORMAT.md#the-address-that-is-signed. Rules 1, 2 and 4 read the address as written, before any URL parser
// and with ASCII-only tests; rule 3 compares it with the host the parser gives, and rule 5 judges the address's 16
// bytes. WHATWG and Foundation do not rewrite the same spellings, so a spelling either would rewrite, or only one would
// take, is refused.
import { Malformed } from "./format.mjs";

export const isASCII = text => /^[\x00-\x7f]*$/.test(text);

const OCTET = "(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])";
const IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);

const isBracketed = host => host.startsWith("[");

// Throws on an address that is not an absolute https URL, or http to a local host (localhost, 127.0.0.0/8, ::1), or, in a
// development build only, http to an address of the local network; or that carries a user name or password.
export function canonicalOrigin(address, { development = false } = {}) {
  const written = hostAsWritten(address);
  checkCharacters(written);
  if (!isBracketed(written)) checkNumbers(written);
  const { protocol, hostname, username, password, origin } = parsed(address);
  if (!isBracketed(written) && !isASCII(written)) checkKeptAsWritten(written, hostname);
  if (isBracketed(hostname)) checkNotMapped(hostname);

  if (protocol !== "https:" && protocol !== "http:") throw new Malformed("not http or https");
  const isAllowed = protocol === "https:" || isLocalHost(hostname) || (development && isLocalNetwork(hostname));
  if (!isAllowed)
    throw new Malformed(development ? "http to a host neither local nor of the local network" : "http to a host that is not local");
  if (username || password) throw new Malformed("a user name or password");
  return origin;
}

export const isLocalHost = hostname =>
  hostname === "localhost" || hostname === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);

// The local network: RFC 1918 (10/8, 172.16/12, 192.168/16), IPv4 link-local (169.254/16), IPv6 unique-local
// (fc00::/7) and names under .local (mDNS). Not 100.64/10, not IPv6 link-local (fe80::/10).
export function isLocalNetwork(hostname) {
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (octets) {
    const [first, second] = octets.slice(1).map(Number);
    const isPrivate = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
    return isPrivate || (first === 169 && second === 254);
  }
  if (isBracketed(hostname)) return /^\[f[cd][0-9a-f]{2}:/.test(hostname); // as WHATWG writes it: lower case, no leading zeros
  return hostname.endsWith(".local") && hostname.length > ".local".length;
}

function parsed(address) {
  try {
    return new URL(address);
  } catch {
    throw new Malformed("not an absolute URL");
  }
}

// 1. The text: no space, control character or backslash; `://` after the scheme; no user name or password.
function hostAsWritten(address) {
  if (/[\x00-\x20\x7f\\]/.test(address)) throw new Malformed("a space, a control character or a backslash");
  const match = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(address);
  if (!match) throw new Malformed("not <scheme>://");
  const [, authority] = match;
  if (authority.includes("@")) throw new Malformed("a user name or password");
  return isBracketed(authority) ? authority.slice(0, authority.indexOf("]") + 1) : authority.replace(/:[^:]*$/, "");
}

// 2. The host as written: an IPv6 address in brackets of hexadecimal digits and colons only, each group one to four
//    digits (Darwin's inet_pton takes more), or a name of ASCII letters, digits, `-`, `_` and `.` and characters outside
//    ASCII; no trailing dot.
function checkCharacters(host) {
  const isIPv6 = () =>
    /^\[[0-9A-Fa-f:]+\]$/.test(host) &&
    host
      .slice(1, -1)
      .split(":")
      .every(group => group.length <= 4);
  const isName = () => !/[\x00-\x2c\x2f\x3a-\x40\x5b-\x5e\x60\x7b-\x7f]/.test(host);
  if (!(isBracketed(host) ? isIPv6() : isName())) throw new Malformed("a character a host may not have");
  if (host.endsWith(".")) throw new Malformed("a trailing dot");
}

// 3. A host written with characters outside ASCII is, lower-cased and label for label (split at the ASCII dot), the
//    host the parser gives, except that a label written outside ASCII may be its xn-- A-label. So fullwidth
//    letters and digits and ideographic full stops, which a parser maps to ASCII, are refused.
function checkKeptAsWritten(written, hostname) {
  const labels = written.toLowerCase().split(".");
  const kept = hostname.split(".");
  const isKept = (label, index) => (isASCII(label) ? label === kept[index] : kept[index].startsWith("xn--"));
  if (labels.length !== kept.length || !labels.every(isKept)) throw new Malformed("a host the parser does not keep as written");
}

// 4. A host not in brackets whose last label is a number to a URL parser (ASCII digits, or 0x and hexadecimal
//    digits) is an IPv4 address, and only four decimal numbers from 0 to 255 with no leading zeros may spell it.
function checkNumbers(host) {
  const lastLabel = host.slice(host.lastIndexOf(".") + 1);
  const isNumber = /^[0-9]+$/.test(lastLabel) || /^0[xX][0-9A-Fa-f]*$/.test(lastLabel);
  if (isNumber && !IPV4.test(host)) throw new Malformed("an IPv4 address not written as four decimal numbers");
}

// 5. No IPv4-mapped IPv6 address (::ffff:0:0/96), judged on the address's 16 bytes, however it was written.
function checkNotMapped(hostname) {
  const bytes = ipv6Bytes(hostname.slice(1, -1));
  const isMapped = bytes.subarray(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (isMapped) throw new Malformed("an IPv4-mapped IPv6 address");
}

// An IPv6 address of hexadecimal groups (no dotted part: rule 2) to its 16 bytes.
function ipv6Bytes(text) {
  const [head, tail] = text.includes("::") ? text.split("::") : [text, null];
  const groupsOf = part => (part ? part.split(":") : []);
  const first = groupsOf(head);
  const last = groupsOf(tail);
  const zeros = tail === null ? [] : Array(8 - first.length - last.length).fill("0");
  const groups = [...first, ...zeros, ...last];
  if (groups.length !== 8 || !groups.every(group => /^[0-9a-f]{1,4}$/i.test(group))) throw new Malformed("an IPv6 address");
  const numbers = groups.map(group => parseInt(group, 16));
  return Uint8Array.from(numbers.flatMap(number => [number >> 8, number & 0xff]));
}
