# The sealed format

The exact bytes of `wink/sealed/1`: how Wink encrypts and signs, and what each request to Wink Cloud carries and answers. It is for whoever changes the SDK's code. What the messages mean, the limits and the errors are in the [protocol](PROTOCOL.md).

`ios/Sources/WinkSealed` and `web/packages/web/sealed` read and write this format, and the [test vectors](#test-vectors) hold both to it. The code and the vectors call Wink Cloud the *relay* and the computer the *host*.

[Conventions](#conventions) · [Suite 1](#suite-1) · [The envelope](#the-envelope) · [What an envelope carries](#what-an-envelope-carries) · [Files](#files) · [Pairing](#pairing) · [Sessions](#sessions) · [The socket](#the-socket) · [Sending](#sending) · [Test vectors](#test-vectors)

## Conventions

- Every integer is unsigned and big-endian: `u8`, `u16`, `u32`, `u64`. `‖` joins bytes.
- A time is in milliseconds since 1970: a `u64` in bytes, a number in Wink Cloud's JSON. Only the documents inside an envelope use ISO 8601.
- In JSON, ids and keys are lowercase hexadecimal, and whole objects (an envelope, an enrolment, a challenge) are base64url without padding.
- An **envelope id** is 21 ASCII characters, `YYYYMMDDTHHMMSSZ-xxxx`: the sender's UTC time when it sealed, and four lowercase hexadecimal digits. An absent id is 21 zero bytes.
- A **key id** (`kid`) is the first 16 bytes of the SHA-256 of a signing public key. It names a device or the computer.
- A **channel id** is 16 random bytes that Wink Cloud makes.
- `Sign(label, data)` is a signature with that ASCII label as its context, so that an object of one kind never passes for another. The labels are `wink/sealed/1 envelope`, `wink/sealed/1 channel`, `wink/sealed/1 invitation`, `wink/sealed/1 enrol`, `wink/sealed/1 certificate` and `wink/sealed/1 session`.

## Suite 1

Every signed object says its **format** (how the bytes are laid out) and its **suite** (the cryptography), one byte each. Both are 1. Suites 0 and 255 are never valid. Nothing is negotiated: a reader refuses a suite it does not know, and one envelope uses one suite throughout.

| | |
|---|---|
| Encrypting to a key | HPKE (RFC 9180), base mode, single shot, with X-Wing (X25519 and ML-KEM-768, draft-connolly-cfrg-xwing-kem-11, KEM `0x647A`), HKDF-SHA256 (`0x0001`) and AES-256-GCM (`0x0002`) |
| Signing | Composite ML-DSA, `id-MLDSA65-Ed25519-SHA512` of RFC 10073: ML-DSA-65 (FIPS 204) and Ed25519 (RFC 8032) |
| Encrypting content | AES-256-GCM with a 16-byte tag |
| Hash | SHA-256 |

| Value | Bytes | Made of |
|---|---|---|
| Receiving public key | 1,216 | ML-KEM-768 (1,184) ‖ X25519 (32) |
| Receiving private key | 32 | X-Wing's seed |
| `enc` | 1,120 | ML-KEM-768 ciphertext (1,088) ‖ X25519 ephemeral key (32) |
| Signing public key | 1,984 | ML-DSA-65 (1,952) ‖ Ed25519 (32) |
| Signing private key | 64 | ML-DSA-65's seed (32) ‖ Ed25519's seed (32) |
| Signature | 3,373 | ML-DSA-65 (3,309) ‖ Ed25519 (64) |

A key pair is always made from its own seeds, never with HPKE's `DeriveKeyPair`. An app keeps its private keys in the keychain, and a page in the browser's storage for its origin, wrapped by a key that cannot be exported.

### Signatures

```
M'  = "CompositeAlgorithmSignatures2025" ‖ "COMPSIG-MLDSA65-Ed25519-SHA512" ‖ u8(length of label) ‖ label ‖ SHA-512(data)
sig = ML-DSA-65.Sign(M', context = "COMPSIG-MLDSA65-Ed25519-SHA512") ‖ Ed25519.Sign(M')
```

A signature is valid only if both halves verify. What cannot be checked, such as a wrong length or a label over 255 bytes, is an invalid signature and never an error. Either half may be randomized.

The Ed25519 half follows RFC 8032 (section 5.1.7) with no freedom left. It is refused when:

- `S` is not below the group order;
- the public key `A` or the point `R` is not in canonical form (y is not below p, or x is 0 with the sign bit set);
- `A` is of small order;
- the encoding of `[S]B − [k]A` is not `R`, byte for byte (the cofactorless equation).

Libraries differ on these cases, so the SDK checks `A` itself before it calls one.

### Encrypting to a key

`Wrap(recipient, info, aad, plaintext)` is HPKE's single-shot seal to the recipient's receiving public key: `enc` ‖ ciphertext. The two values of `info` are `wink/sealed/1 cek` and `wink/sealed/1 label`.

An X25519 key of low order is refused both ways: in the `enc` a reader gets, and in the key a sender would seal to. Those are the ones whose value, without its top bit and modulo p, is 0, 1, p − 1 or one of the two of order 8. X-Wing by itself does not refuse them.

### Checking a public key

A public key is checked where it arrives, before it is ever used:

- **A signing key**: its Ed25519 half is in canonical form, is not of small order and is torsion-free.
- **A receiving key**: its ML-KEM-768 half passes the modulus check of FIPS 203 (section 7.2), every coefficient below 3,329, and its X25519 half is not of low order.

## The envelope

Everything between a device and the computer travels in an envelope: a header that Wink Cloud reads, a body that only its recipient can open, and the sender's signature over both.

### Layout

| Offset | Bytes | Field | |
|---|---|---|---|
| 0 | 4 | `magic` | ASCII `wink` |
| 4 | 1 | `format` | 1 |
| 5 | 1 | `suite` | 1 |
| 6 | 1 | `kind` | 1 instruction, 2 receipt, 3 entry, 4 presence |
| 7 | 1 | `state` | On a receipt, 1 for `received` and `working`, 2 for `done` and `failed`. Otherwise 0 |
| 8 | 16 | `channel` | |
| 24 | 21 | `id` | The envelope's id |
| 45 | 21 | `about` | The instruction it is about, or zeros. See [what an envelope carries](#what-an-envelope-carries) |
| 66 | 16 | `from` | The sender's kid |
| 82 | 1 | `r` | How many recipients, 1 to 32. Wink Cloud takes exactly one |
| 83 | 16·r | `to` | Their kids, each once |
| | 1 | `f` | How many files, 0 to 32. Only an instruction has any |
| | 25·f | `files` | For each: its id (16) ‖ the size of its ciphertext (`u64`) ‖ 1 if it is a recording, else 0 (`u8`) |
| | 1,168·r | `keys` | For each recipient, in the order of `to`: `enc` (1,120) ‖ the wrapped content key (48) |
| | 4 | `L` | The length of the body, 272 to 65,552: always 16 more than a multiple of 256 |
| | L | `body` | The sealed document |
| | 3,373 | `sig` | `Sign("wink/sealed/1 envelope", everything before)` |

The **header** is everything before `body`: 88 + 1,184·r + 25·f bytes. Nothing follows the signature. An envelope measures at most 131,072 bytes.

### Sealing

1. Pad the document, at most 65,532 bytes of UTF-8 JSON: its length (`u32`) ‖ the document ‖ zeros up to the next multiple of 256.
2. Make a random 32-byte content key and wrap it for each recipient: `Wrap(recipient, "wink/sealed/1 cek", channel ‖ id ‖ recipient's kid, content key)`.
3. Write the header, then the body: AES-256-GCM of the padded document with the content key, a nonce of 12 zeros and the header as aad.
4. Sign.

An id is sealed once. The sender keeps the bytes until Wink Cloud has answered, and a retry sends exactly those: sealed again, they would be other bytes under a used id. Only a [replacement](#changing-and-withdrawing) puts new bytes under the same id.

### Opening

A reader checks in this order and drops the envelope at the first that fails. It acknowledges what it drops too. The names are the ones the vectors use.

1. It has the layout above (`malformed`) and a suite the reader knows (`unknown_suite`).
2. `channel` is the reader's (`wrong_channel`).
3. `from` is somebody it trusts: for the computer, a device it signed in and has not unpaired; for a device, the computer it is paired with (`unknown_sender`).
4. The signature verifies with the key the reader holds for that sender (`bad_signature`).
5. The time in the id is at most 8 days and 10 minutes behind the reader's clock and after its watermark (`stale`), and at most 24 hours and 10 minutes ahead (`future`).
6. The reader has not acted on that id (`seen`).
7. Its own kid is in `to` (`not_addressed`), and the kind is one it reads: the computer reads instructions, a device the rest (`wrong_kind`).
8. Its wrapped key opens, and then the body (`cannot_open`).
9. The padding is exactly the one that sealing makes (`bad_padding`).
10. The document is a JSON object in UTF-8 (`bad_document`) that agrees with the header (`disagrees`). A presence is later than the one the device holds (`older_presence`).

### Clocks

- **The sender's clock is wrong.** Wink Cloud takes an id at most 7 days and 10 minutes behind its own clock and 10 minutes ahead. Otherwise it answers `400 bad_time` with `now`, its time. The sender makes its ids with that difference from then on, and seals the document again under a new one.
- **`future`: the reader's clock is behind.** It keeps the envelope and acknowledges it, and tries again when its clock changes and at least every hour. It gives up 8 days and 10 minutes after the envelope arrived. It holds at most 64, and at most 1 GiB with their files; past that, the oldest go.
- **`stale`: the reader's clock is ahead**, or the envelope is old. It is dropped, never held.
- **No replays.** A reader keeps the id of everything it opened until the id would be `stale`. When it forgets some, it first writes down the **watermark**: the time of the latest one forgotten. Nothing at or before the watermark is opened again, even if the clock is set back.

## What an envelope carries

| Kind | From → to | Its document | Agrees with the header when |
|---|---|---|---|
| Instruction | Device → computer | An [instruction](PROTOCOL.md#instruction) | Its `id` is the envelope's. Its attachments' `file` objects are the header's files, in the same order and with the same sizes. `about` is its `refersTo` (a correction or a cancellation) or its `thread` (a message), and zeros in any other |
| Receipt | Computer → device | A [receipt](PROTOCOL.md#receipt) | Its `id` is `about`, and its `state` is the header's |
| Entry | Computer → device | A [conversation entry](PROTOCOL.md#conversation), or several | Its `id` is the envelope's, and `about` is zeros. A step has an `about` inside |
| Presence | Computer → device | A [presence](PROTOCOL.md#presence) | `at` is a time, `attended` a boolean, and `handles` has its three booleans |

The computer answers only the device that sent the task.

**Several entries** may share an envelope: `{"entries": [ … ]}`, with one or more whole entries whose ids go strictly up. The envelope's id is the first one's. A reader takes each as if it had come alone, and drops the whole envelope (`disagrees`) if one is wrong or if there is a `receipt` key.

**The end comes last.** The computer sends the entries it holds of an instruction before its final receipt.

**Drawing a conversation.** Entries go in the order of their ids. The `reply` or `reason` of a receipt goes at its `at`, after the entries of that second and after what it answers. A step said of several instructions at once arrives as one entry for each, with the same `text` and `at`, and is drawn once.

**A task's own light** follows its receipts and steps: yellow while it is only `received`, green while it is `working`.

### Attachments

Each attachment says where its bytes are and how to open them:

```json
{ "name": "capture.png", "contentType": "image/png", "size": 482113,
  "file": { "id": "<32 hex>", "key": "<64 hex>", "sha256": "<64 hex>", "size": 482129 } }
```

`size` is the original's and `file.size` the ciphertext's. `key` is the file's own AES-256 key, and `sha256` is of the ciphertext. Three more fields are optional:

- **`file.transfer`**: `"wnkt1"` when what was sealed is a lossless packet of Wink Transfer, which the computer turns back into the original. The SDK sends them only while the last presence says `"winkTransfer": 1` in its `handles`, also `"winkTransferRaw": 1` for the files of a page, and only when the packet is smaller. The files of one page, once restored, measure at most 64 MiB.
- **`file.sourceSize`**: the size before a smaller encoding, to show it.
- **`file.videoTransfer`**: how a video was converted, to show it. `codec` is `hevc`, `h264` or `original`. With `original`, `originalReason` is `noSavings`, `encoderFailed`, `invalidOutput`, `incompatible`, `unsupported` or `storage`. `hevcFailure` and `h264Failure` say where an attempt failed: `input`, `tracks`, `dimensions`, `decoding`, `encoding`, `pipeline`, `validation`, `output`, `unavailable`, `cancelled` or `unknown`.

### Page recordings

`timeline.json` says what happened, in seconds from the start and in CSS pixels of the viewport:

```json
{ "duration": 12.4,
  "frames": [{ "t": 0, "file": "frame-0001.html", "height": 2400 }],
  "scroll": [{ "t": 1.2, "x": 0, "y": 300 }],
  "strokes": [[[120, 80, 2.1], [124, 86, 2.2]]],
  "taps": [{ "t": 3.4, "x": 60, "y": 200 }],
  "voice": { "file": "voice.m4a" },
  "assets": { "wink-asset-0123456789abcdef-0001": "data:image/png;base64,…" } }
```

`height` is the page's full height in that frame, and each point of a stroke is x, y and time. `assets` has the images and fonts of a local page once each. The frames name them instead of repeating them: `wink-asset-`, 16 hexadecimal digits drawn for that recording, and a number.

### Checking a quiet device

A paired SDK with no work restores its last confirmed state and timestamp locally. Sending or resuming work opens a connection. A manual check asks for `GET /usage?include=state` and drains waiting envelopes. The response can include `aliases` and `host` alongside the weekly figures. An older relay can return just the figures. A successful send can include the same figures in `usage`. For a plan without a weekly quota, `404 unknown` on this usage request clears any old balance. The device still checks aliases and drains the inbox.

An account shares six sends and checks in a rolling second across its devices and computers. A `429 rate_limited` or `429 suspended` reply can carry `retryAt` in Unix milliseconds and `Retry-After` in seconds. Automatic attempts wait at least until the later deadline. A manual block is `403 inactive`.

A block ends the session and stops automatic attempts, including uploads to the relay. The same applies to a socket closed with code `1008` and reason `no access` or `suspended <until>` (Unix milliseconds). The pairing and pending envelopes stay. The device remembers the block across restarts for this pairing until the deadline, or indefinitely when no deadline was given. An explicit refresh can ask for a new session to check whether the administrator has restored access early. Only a successful sign-in with the same identity lets pending work resume.

### Which presence counts

A device keeps the presence with the latest `at`. To compare the next one, it keeps that time or its own clock plus 10 minutes, whichever is earlier. A presence counts for 24 hours from when it arrived, and only if it arrived during the computer's present connection to Wink Cloud.

## Files

Each file is sealed under a random 32-byte key of its own. The plain bytes are cut into chunks of 1,048,576 bytes; the last may be shorter, and an empty file is one empty chunk. Chunk i, from 0, is AES-256-GCM with no aad and the nonce `7 zeros ‖ u32(i) ‖ u8(1 if it is the last, else 0)`. The ciphertext is the chunks one after the other, each 16 bytes longer than it was. A reader refuses one that ends before a chunk marked as the last.

### Uploading

If the relay explicitly refuses the first envelope before admission, the device can upload an expired file again or prepare the same original for a computer that can no longer read the compressed version. The Swift SDK keeps a digest of each original in its local send record for this check. If a previous attempt may have arrived, the device keeps the exact sealed envelope for replay.

1. **`POST /files`** with what Wink Cloud needs to admit it:

   | Field | |
   |---|---|
   | `size` | Bytes of ciphertext |
   | `mediaType`, `recording` | `video` with `true`; `audio` or `screenshot` with `false` |
   | `durationMs` | Whole milliseconds, for video and audio only |
   | `grouped` | `true` on each file of a page capture (`screenshot`) or of a page recording (`video`, each with the recording's duration) |
   | `singlePut` | `true` if the device can send more than 5 MiB in one request |

   → `201 {"id", "partSize", "parts": ["<url>", …], "expires"}`. Parts measure 5 MiB, or the file goes whole. `backgroundUploadOrigins`, optional, lists the storage origins that iOS may upload to in the background.

   Refused with `400 malformed` (the size), `400 invalid_media` (the rest), `413 file_too_large` or `413 media_too_long`, both with `max`, `429 over_cap` or `429 file_budget`.
2. **`PUT`** each part to its address and keep its `ETag`. An address of a part is good for an hour, and that of a whole file for a few minutes. **`GET /files/<id>/upload`** gives fresh ones, so that an upload goes on where it stopped.
3. **`POST /files/<id>/complete`** with `{"etags": [ … ]}` → `204`, also when repeated. `400 bad_file` if the size is not the one declared.

Then one envelope names the file, and only one. A file that nobody names goes at its `expires`.

### Downloading

The computer asks **`GET /files/<id>`** → `200 {"url", "expires", "mediaType", "grouped"}`, an address good for 15 minutes. It checks the size and the digest, opens the chunks, checks that the media is what was declared, and then sends **`DELETE /files/<id>`** → `204`, also when repeated.

## Pairing

The computer decides who belongs to a channel: a device enters with an invitation that works once and a certificate that the computer signs.

```
computer ── channel request ──────────────▶ Wink Cloud               once, to make the channel
computer ── invitation ───────────────────▶ Wink Cloud               for each new device
computer ── its reference, encrypted ─────▶ device                   after the six digits
device ──── asks for the invitation ──────▶ Wink Cloud               and checks it against the reference
device ──── enrolment ────────────────────▶ Wink Cloud ─▶ computer
computer ── certificate ──────────────────▶ Wink Cloud ─▶ device
```

### The six digits

The six digits find the computer, and the number of eight digits proves that nobody stands between the two. Each step is a `POST` to `<cloud>/v2/link/…`, except the first, in this order:

| Request | Who | Body → answer |
|---|---|---|
| `POST <channel>/link/start` | Computer | `{"invitation", "commitment"}` → `{"code", "token", "expires"}` |
| `claim` | Device | `{"version": 3, "code", "name", "publicKey"}` → `{"ticket", "commitment"}` |
| `nonce` | Device | `{"ticket", "nonce"}` → `{}` |
| `status` | Computer | `{"code", "token"}` → `{"state", "name", "publicKey", "nonce"}`, the device's. `state` is `claimed`, `revealed`, `approved` or `linked` |
| `reveal` | Computer | `{"code", "token", "publicKey", "nonce"}`, its own → `{}` |
| `peer` | Device | `{"ticket"}` → `{"publicKey", "nonce"}`, the computer's |
| `approve` | Computer | `{"code", "token", "box"}` → `{}` |
| `result` | Device | `{"ticket"}` → `{"box"}` |
| `cancel` | Either | `{"code", "token"}` or `{"ticket"}` → `{}` |

`status`, `peer` and `result` answer `202 {"pending": true}` until the other side has done its part. Bytes here are standard base64 with padding. A code lasts three minutes at most and serves one device.

Each side makes a P-384 key pair and a random nonce of 32 bytes for this exchange alone: `KH` and `NH` the computer's, `KD` and `ND` the device's. A key is its 97 uncompressed bytes. `lp(x)` is the length of `x` (`u16`) ‖ `x`.

```
commitment = SHA-256("Wink Link v3 commit" ‖ 00 ‖ KH ‖ NH)
T          = SHA-256("Wink Link v3" ‖ 00 ‖ lp(origin) ‖ lp(code) ‖ lp(name) ‖ lp(KH) ‖ lp(NH) ‖ lp(KD) ‖ lp(ND))
number     = the first 6 bytes of SHA-256("Wink Link v3 number" ‖ 00 ‖ T), modulo 100,000,000, shown as 12 34 56 78
key        = HKDF-SHA256(ECDH secret, salt = T, info = "Wink Link v3 box"), 32 bytes
box        = nonce (12) ‖ AES-256-GCM(key, the reference's 83 characters) ‖ tag (16), 111 bytes
```

`origin` is Wink Cloud's address in [its one form](#the-address-that-is-signed). `name` is 1 to 64 UTF-16 units, not only spaces, with no control, format or line-separator characters.

The order is what protects it. The computer commits to `KH` and `NH` before it knows anything of the device, and the device gives `ND` only once it holds that commitment. The device checks that `KH` and `NH` open it, and cancels if they do not. Each side goes on only after the person says that the numbers match, and with the values it had then.

Refused with `400 malformed`, `400 outdated` (another `version`), `403 denied` (not this code's token or ticket), `404 unknown` (a server without codes), `409 claimed` (another device has it), `409 other_address` (the two sides use different addresses), `409 not_pending` (out of turn), `410 cancelled`, `410 expired`, `429 rate_limited` and `503 unavailable`. The same body again is not refused, except a claim.

`docs/vectors/link-3.json` has examples, which `node scripts/link-vectors.mjs` checks. This exchange is not part of the frozen format.

### The invitation

It hangs on a **secret** of 16 random bytes that Wink Cloud never sees.

| Bytes | Field |
|---|---|
| 1 · 1 · 1 · 1 | Format, suite, role and uses, all 1 |
| 16 | Channel |
| 16 | Invitation id: the first 16 bytes of `SHA-256("wink/sealed/1 invitation id" ‖ 00 ‖ secret)` |
| 8 | Expires, at most 24 hours ahead |
| 32 | `SHA-256(tag)`, where `tag` is the first 16 bytes of `HMAC-SHA256(secret, "wink/sealed/1 cloud tag")` |
| 1,984 · 1,216 | The computer's signing and receiving public keys |
| 3,373 | `Sign("wink/sealed/1 invitation", the bytes above)`: 6,649 in all |

The **reference**, which the box carries, is `WINK1-` and the base32 (RFC 4648, upper case, no padding) of channel ‖ computer's kid ‖ secret: 83 characters. A reader refuses any other spelling.

The device fetches the invitation with `GET /invitations/<id>`, without a session (`404 unknown_channel`, `404 unknown`, `410 expired`, `410 used` or `429 rate_limited`), and drops it at the first check that fails: its layout (`malformed`, `unknown_suite`), its channel (`wrong_channel`), that its signing key has the reference's kid (`wrong_host`), [both keys](#checking-a-public-key) (`bad_key`), its signature (`bad_signature`), that its id and tag come from the secret (`wrong_secret`), and its time (`expired`). From then on it trusts that computer alone.

### The enrolment

`POST /devices`, without a session → `202 {"device": "<kid>", "state": "pending"}`.

| Bytes | Field |
|---|---|
| 1 · 1 | Format and suite, both 1 |
| 16 · 16 · 16 | Channel, invitation id and `tag` |
| 1,984 · 1,216 | The device's signing and receiving public keys |
| 32 | Proof: `HMAC-SHA256(secret, "wink/sealed/1 enrol proof" ‖ 00 ‖ channel ‖ invitation id ‖ both keys)` |
| 1,200 | The device's name for the computer: `Wrap(computer, "wink/sealed/1 label", channel ‖ device's kid, the name)`, at most 64 bytes of UTF-8 without zeros, padded with zeros to 64 |
| 3,373 | `Sign("wink/sealed/1 enrol", the bytes above)`, with the device's new key: 7,855 in all |

Wink Cloud refuses it with `404 unknown_channel`, `400 malformed`, `400 unsupported_format`, `400 unsupported_suite`, `400 wrong_channel`, `404 unknown` (the invitation), `403 bad_tag`, `410 expired`, `410 used`, `400 bad_key`, `400 bad_signature`, `409 device_exists`, `403 link_required`, `409 link_conflict` or `429 too_many_devices`.

The computer trusts none of that and checks again, in this order: `malformed`, `unknown_suite`, `wrong_channel`, `unknown_invitation`, `expired`, `used`, `bad_proof`, `bad_key`, `bad_signature` and `bad_label` (it does not open, has a zero inside or is not UTF-8). After the first one that passes it forgets the secret, so an invitation serves once.

Then it signs the **certificate**, and the device hears `{"t": "enrolled"}` on its socket:

| Bytes | Field |
|---|---|
| 1 · 1 · 1 | Format, suite and role, all 1 |
| 16 · 16 | Channel, and the device's kid |
| 8 | Issued |
| 1,984 · 1,216 | The device's signing and receiving public keys |
| 3,373 | `Sign("wink/sealed/1 certificate", the bytes above)`: 6,616 in all |

A device that nobody signs in within 24 hours is gone, and pairs again.

**A device that is already in.** A page that lost its note of the channel but still has its key answers the new invitation with it. `409 device_exists`, or `410 used` when it asks again, means that it is still paired.

**Unpairing.** Wink Cloud closes the device's connections, refuses it with `403 revoked` from then on, and deletes what waited for it and everything it knew of it but its kid and its dates. When a channel is removed, its devices get the same answer for 30 days, and then `404 unknown_channel`.

### What only the computer asks

| Request | |
|---|---|
| `POST <cloud>/v2/login/device` · `/token` | Sign the account in: the OAuth device grant (RFC 8628) with JSON bodies |
| `POST <cloud>/v2/channels` | With that token, a **channel request**: format ‖ suite ‖ the computer's two public keys ‖ `Sign("wink/sealed/1 channel", the bytes before)`, 6,575 bytes → `201 {"channel"}`. Refused with `400 bad_key`, `400 bad_signature`, `403 inactive` or `429 too_many_channels`, with `max` |
| `GET <cloud>/v2/channels` · `PUT` | With that token, the names of the account's computers and channels. `PUT` first gives those of this computer |
| `DELETE <cloud>/v2/channels/<channel>` | With that token, takes the channel out of the account → `204`, or `404 unknown_channel` when it is not of that account |
| `POST /invitations` | The invitation → `201 {"id", "expires"}`. Refused with `400 wrong_channel`, `wrong_keys`, `bad_signature` or `bad_expiry`, or `409 id_taken` |
| `POST /devices/<kid>/certificate` | The certificate → `200 {"device", "state": "enrolled"}`. Refused with `400 wrong_channel`, `wrong_id`, `wrong_keys` or `bad_signature`, `404 unknown`, `409 not_pending` or `409 link_conflict` |
| `GET /devices` | `{"devices": [{"id", "state", "enrolled", "lastSeen", "label"}]}` |
| `DELETE /devices/<kid>` | Unpairs it → `204`, also when repeated |

A device that asks for one of the last four gets `403 not_host`.

## Sessions

Nobody shares a password for a channel. Each party signs a challenge with its key and gets a token.

1. **`GET /session`** → `{"challenge", "expires"}`: 16 to 255 bytes, good for one proof within two minutes.
2. **`POST /session`** with the **session proof**:

   | Bytes | Field |
   |---|---|
   | 1 · 1 | Format and suite, both 1 |
   | 16 · 16 | Channel, and the party's kid |
   | 1 · 1 to 255 | The length of the address, and the address |
   | 1 · 16 to 255 | The length of the challenge, and the challenge |
   | 3,373 | `Sign("wink/sealed/1 session", the bytes above)` |

   → `200 {"token", "expires", "role": "device", "state": "enrolled", "policy": { … }}`. `role` is `host` for the computer, `state` is `pending` until the device has its certificate, and `policy` is the [limits in force](PROTOCOL.md#what-a-message-may-measure).

Refused with `429 rate_limited`, `400 malformed`, `400 unsupported_format`, `400 unsupported_suite`, `400 wrong_channel`, `401 wrong_origin`, `401 bad_challenge` (take another), `403 unknown_key` (not a device of the channel), `403 revoked`, `401 bad_signature` or `403 inactive`.

Both requests say who asks, as `?client=ios/1.2` or `web/1.2`. A version that Wink Cloud no longer takes gets `400 outdated`, with `oldest`.

**The token** lasts a day and goes as `Authorization: Bearer`. It is 1 to 1,024 ASCII letters, digits, `-`, `_` or `.`. A socket outlives it, and the next request signs in again. Whoever holds it can act as the device until it expires, so it never goes to a log.

### The address that is signed

The proof carries Wink Cloud's address, so that a proof for one server is worth nothing at another. Both platforms must write the same bytes for the same address:

- the scheme and the host in lower case, a name outside ASCII in its `xn--` form, and the port only when it is not the default;
- no path, query, fragment, final slash, user or password;
- an IPv6 address as a browser writes it: hexadecimal groups without leading zeros, and the longest run of two or more zero groups, the first if two are as long, as `::`. Never with a dotted part.

In a browser that is `new URL(address).origin`. Foundation keeps the case and the default port and does not shorten IPv6, so the Swift SDK writes it itself.

URL parsers do not agree on odd spellings, so an address with one is refused instead of corrected:

1. There is no space, control character or backslash, and `://` follows the scheme.
2. The host is made of ASCII letters, digits, `-`, `_`, `.` and characters outside ASCII, and does not end in a dot; or it is an IPv6 address in brackets, of hexadecimal digits and `:` only, with one to four digits in each group.
3. A host with characters outside ASCII is, label by label, the one the parser gives, or its `xn--` form. That refuses fullwidth letters and ideographic full stops.
4. A host whose last label is a number (digits, or `0x` and hexadecimal digits) is an IPv4 address: four decimal numbers from 0 to 255 without leading zeros.
5. An IPv6 address is not an IPv4-mapped one (`::ffff:0:0/96`), however it is written.

Rules 1, 2 and 4 read the text as it was written, by its ASCII values. The scheme is `https`. Plain `http` is only for loopback (`localhost`, `127.0.0.0/8`, `::1`) and, in a development build of the SDK, for the local network: the ranges of RFC 1918, `169.254.0.0/16`, `fc00::/7` and names in `.local`.

## The socket

`GET /socket` opens a WebSocket. A page cannot set headers on one, so the token goes in the list of subprotocols, which has exactly two values:

```
Sec-WebSocket-Protocol: wink.v2, wink.token.<token>
```

Wink Cloud answers `wink.v2` alone. The SDK closes a socket that answers anything else.

It refuses the upgrade with `400 malformed` (the list), `426 malformed` (no upgrade), `401 unauthorized`, `403 revoked`, `403 not_enrolled` (a pairing that lapsed), `403 inactive` or `429 too_many_connections`. A browser does not show any of them to a page, so the SDK then asks once for `GET /envelopes?after=<n>&limit=0`, which hands nothing over and answers with the same error.

### Messages

| From | Message | |
|---|---|---|
| Both | Binary | From a client, an envelope. From Wink Cloud, its number `n` (`u64`) ‖ an envelope |
| Client | `{"t": "hello", "after": n}` | Always the first. It asks for everything above `n`, the highest number it was handed and has kept. A computer that handles presence requests adds `"presence":true` |
| Device | `{"t":"presence"}` | After `synced`, when a pending attachment lacks recent signed capabilities. One request until the computer replies or the connection is lost |
| Wink Cloud | `{"t":"presence","kid":"…"}` | To a computer that opted in, when a returning device needs its signed presence |
| Client | `{"t": "ack", "upTo": n}` | It has everything up to `n` |
| Wink Cloud | `{"t":"ping"}` | A one-time check before delivery. The SDK sends neither periodic nor on-demand pings |
| Wink Cloud | `{"t": "synced", "n": n}` | What was waiting has been handed over |
| Wink Cloud | `{"t": "posted", …}` · `{"t": "refused", …}` | The answer to an envelope, with the fields it has over HTTP and, when refused, its `id` and `status` |
| Client | `{"t":"pong"}` | The answer to a relay check, exactly these bytes |
| Wink Cloud | `{"t": "host", "connected", "since"}` | To a device: whether the computer is connected. After `synced`, and when it changes |
| Wink Cloud | `{"t": "enrolled"}` | To a device: the computer has signed it in |
| Wink Cloud | `{"t": "enrol", "device", "request"}` | To the computer: a device waits for its certificate |
| Wink Cloud | `{"t":"unlinked"}` | To the computer: a device was unpaired from the account's page |

### Delivery

- Envelopes come in order and at least once. After a cut, whatever was not acknowledged comes again, and [the ids](#opening) make a repeat harmless.
- Acknowledgements are cumulative, and Wink Cloud deletes what is acknowledged. So a party acknowledges in order, and only what it has kept or dropped.
- `after` never comes from the answer to an envelope of one's own: its number belongs to the same count, and would skip what arrived meanwhile. For the same reason it is not the `n` of `synced`.
- A channel takes at most 5 device connections at once, 4 from the same device, and one of the computer.

| Close code | Means | The SDK |
|---|---|---|
| `4400` | A message it does not know | |
| `4403` | The device was unpaired, its pairing lapsed, or the channel was removed | Asks to pair again |
| `4408` | It did not answer a ping, or a message could not be handed over | Connects again at once |
| `4409` | The computer opened a newer connection | |
| `1008` | `suspended <until>` with the deadline in Unix milliseconds, or `no access` without a deadline | Treats these as `suspended` and `inactive` respectively. Other reasons do not block the account |

### Without a socket

- **`GET /envelopes?after=n&limit=k`**, with k from 0 to 64 (32 by default) → `{"envelopes": [{"n", "envelope"}], "more", "host": {"connected", "since"}}`, at most 1 MiB. The computer gets `enrolments` in place of `host`. Ask again at once while `more` is true, and otherwise no sooner than 30 seconds later.
- **`POST /acks`** with `{"upTo": n}` → `204`.
- **`POST /envelopes`** with the envelope's bytes.

## Sending

`POST /envelopes`, or a binary message on the socket, answers:

- `201 {"id", "n", "expires"}`, and for an instruction `"counted"`: whether it was taken from the quota;
- `200` with the same fields when Wink Cloud already has exactly those bytes. Nothing is stored or counted again.

`expires` is when it goes if nobody collects it: the plan's time after it arrived, or 7 days and 10 minutes after the time in its id, whichever is first. Until then Wink Cloud remembers the id, the hash and the files of an instruction even after the computer has it, and so recognises a repeat.

### What Wink Cloud checks

Fourteen things, roughly in this order, and it answers the first that fails:

1. The token is of this channel: `401 unauthorized`.
2. The device is enrolled and its account active: `403 revoked`, `403 not_enrolled`, `403 inactive`.
3. The envelope measures at most 131,072 bytes: `413 too_large`.
4. The magic and the format: `400 malformed`, `400 unsupported_format`.
5. The suite is the channel's: `400 unsupported_suite`.
6. The rest of the [layout](#layout): `400 malformed`, or `413 too_large` for too long a body.
7. `channel` is the one of the path: `400 wrong_channel`.
8. `from` is the session's: `403 wrong_sender`.
9. A device sends instructions, and the computer the other kinds: `403 kind_not_allowed`.
10. There is one recipient: the computer, or an enrolled device. A receipt goes to the device that sent the task: `400 bad_recipient`.
11. The signature: `400 bad_signature`.
12. The id. Its time is within the [window](#clocks) (`400 bad_time`, with `now`), and no other envelope has it (`409 id_taken`). An instruction without files measures at most `textWireBytes` (`413 too_large`, with `max`).
13. Each file was uploaded by this device, is complete, has that size and that mark, and no other envelope names it: `400 bad_file`, `400 invalid_media`. The files of each type fit the policy: `413 file_too_large`, with `max`.
14. There is room for the instruction, as follows.

The names of the vectors begin with the place of a check in this list, so its order does not change.

### Tasks and follow-ups

What an instruction names in `about` decides how it counts:

| | When | Counted | Refused with |
|---|---|---|---|
| **Follow-up** | It names an open task of the same device, brings no file, and is among the first ten of that task | No | |
| **Extra follow-up** | It names an open task, and brings a file or comes after those ten | Yes | `429 over_cap` |
| **Task** | Any other | Yes | `429 too_many_open` with 20 open already, `422 id_too_old`, `429 over_cap` |

A task is **open** from when it is sent until its last receipt or its `expires`. An instruction that names a task of another device is refused with `404 unknown`, and one that names a withdrawn task with `410 withdrawn`: it is not counted.

`422 id_too_old`, with `now`, means that the task was written too long ago to be kept for the plan's whole time. If Wink Cloud surely never took it, the SDK sends it again under a fresh id. If an earlier attempt may have arrived, it says so and does not send it again by itself.

### Changing and withdrawing

Wink Cloud keeps a coarse state of each instruction: `waiting` until it is handed to the computer, then `delivered`, `received` after the first receipt and `finished` after the last. While it is `waiting`, its sender can:

- **replace it**, with `PUT /envelopes/<id>` and a new envelope with the same `id` and `about` → `200 {"id", "n", "expires"}`, the ones it had. Only what it adds is counted, such as a first file.
- **withdraw it**, with `DELETE /envelopes/<id>` → `204`. Its follow-ups go with it, and nothing is given back to the quota.

Both answer `409 not_waiting` once the computer has it, and `404 unknown` when it is not there. A replacement can also get `400 wrong_id`, for another `id` or `about`.

### After an answer that never came

A `5xx`, a timeout or a cut decides nothing: the same request goes again, more slowly each time. Most give the same answer as the first time. The others say that the first one worked:

| Repeated | Answers | It worked if |
|---|---|---|
| `POST /devices` | `410 used` | A session opens as `pending` or `enrolled`. With `403 unknown_key`, another device used the invitation |
| `POST /devices/<kid>/certificate` | `409 not_pending` | `GET /devices` has it as `enrolled` |
| `POST /invitations` | `409 id_taken` | Always |
| `DELETE /envelopes/<id>` | `404 unknown` | Always: nothing of it will be delivered |
| `POST /session` | `401 bad_challenge` | It takes another challenge |

`409 id_taken` for bytes that were sent only once means that another sender drew the same id in the same second: the SDK seals again under a new one.

## Test vectors

`docs/vectors/sealed-1` has examples of everything above, and of everything that must be refused. Its seven files are **frozen**: `SHA256SUMS` has their sums, and `scripts/sealed-vectors/frozen.mjs` has the sum of `SHA256SUMS`. Changing a byte, a field or an answer is a new suite or a new format, not an edit.

What each file holds, and the programs that make and check them, are in [scripts/sealed-vectors](../scripts/sealed-vectors/README.md).
