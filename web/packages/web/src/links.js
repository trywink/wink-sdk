// The addresses of a text that open from it: only those of http and https. What closes the sentence around one is not
// of it. `ui/links.json` has the cases, for every SDK.
const ADDRESS = /(?<![A-Za-z0-9_])https?:\/\/[^\s<>"`]+/gi;
const PUNCTUATION = ".,;:!?'’”»*_";

// Each one with where it starts: [index, address].
export const linksIn = text =>
  [...text.matchAll(ADDRESS)].map(({ 0: found, index }) => [index, addressOf(found)]).filter(([, address]) => opens(address));

// Whether an address is a whole one of http or https.
export function opens(address) {
  try {
    return /^https?:\/\/[^\s<>"`]+$/i.test(address) && !!new URL(address);
  } catch {
    return false;
  }
}

function addressOf(found) {
  let end = endWithoutPunctuation(found, found.length);
  for (const [open, close] of ["()", "[]", "{}"]) {
    const address = found.slice(0, end);
    let unopened = address.split(close).length - address.split(open).length;
    for (; unopened > 0 && found[end - 1] === close; unopened--) end = endWithoutPunctuation(found, end - 1);
  }
  return found.slice(0, end);
}

function endWithoutPunctuation(found, end) {
  let last = end - 1;
  while (last >= 0 && PUNCTUATION.includes(found[last])) last--;
  return last + 1;
}
