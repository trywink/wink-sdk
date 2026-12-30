# Sealed test vectors

Makes and checks the test vectors of the [sealed format](../../docs/SEALED-FORMAT.md), which are in `docs/vectors/sealed-1`. It needs Node 24.7 or later.

```sh
node frozen.mjs              # the files are the frozen ones; nothing to install
npm ci
node vectors.mjs check       # every check below but CryptoKit's; exits 1 if any fails
node independent-check.mjs   # the independent reading alone
node vectors.mjs generate    # writes the files; a second run writes the same bytes

# CryptoKit, on macOS 26 or later
swiftc -O -j4 cryptokit/*.swift -o /tmp/wink-ck && /tmp/wink-ck ../../docs/vectors/sealed-1
```

The files are [frozen](../../docs/SEALED-FORMAT.md#test-vectors), with the names in them.

## The files

| File | What it has |
|---|---|
| `keys.json` | The parties, with their seeds and public keys: `host` is the computer, `phone` and `page` are paired devices, and the others are pending, revoked, unknown or new |
| `primitives.json` | Signatures and key wraps, valid and not, and keys that nobody should encrypt to |
| `envelopes.json` | Seven envelopes, with each value on the way to their bytes |
| `files.json` | An empty file, a small one and one of two chunks |
| `pairing.json` | The objects of pairing and sessions. `origins` has addresses as somebody may write them, with what a release build signs for each (`origin`) and what a development build does (`development`), or `null` where it refuses |
| `refusals.json` | Requests to Wink Cloud and the answer each must get. `state` is the channel before the request, a vector's own `state` what differs from it, and `then` the request that comes next |
| `readers.json` | What the computer and a device open, drop or hold, and what each checks of an invitation or an enrolment. Also a task's light, and the order of a conversation |

Bytes are lowercase hexadecimal, and a value with `zeros` goes on with that many zero bytes. Every seed and random value comes from a fixed name.

A name of `POST /envelopes` begins with the place of the check that answers, in [this list](../../docs/SEALED-FORMAT.md#what-wink-cloud-checks). The rules that `origins` names are [these five](../../docs/SEALED-FORMAT.md#the-address-that-is-signed). Any other number in a name is only part of it.

## The programs

| Program | Reads with | Checks | Does not check |
|---|---|---|---|
| `vectors.mjs check` | The code that writes them | That the files come out the same, that everything opens and verifies, and every answer in `readers.json`. Then it runs the next two | A layout that it writes and reads wrong in the same way |
| `crosscheck.mjs` | Node's OpenSSL, and hpke-js | Every signature and key wrap, and the standards' own examples (`kats.json`) | Layouts and answers |
| `independent-check.mjs` | Its own code, written from the document's tables, over Node's OpenSSL | Every layout, all of `readers.json`, the keys and the addresses | What Wink Cloud answers when the layout is right |
| `cryptokit/` | CryptoKit | Every signature, key wrap and small file, the keys, and every invitation | File entries, session proofs, addresses, and the rest of `readers.json` |

`vectors.mjs` uses `suite1.mjs` (the cryptography), `formats.mjs` (the layouts) and `reader-check.mjs` (a reader's checks, in their order). The other programs use none of them.

`swift test`, and `npm run test:sealed` in `web/`, read the same files. Of `refusals.json` they check what depends on the bytes alone, and at least 140 answers each.
