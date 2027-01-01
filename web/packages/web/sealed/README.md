# Sealed messages in the browser

The browser encrypts tasks and attachments before sending them through Wink Cloud. Follow the [Web installation guide](../../../../docs/INSTALLATION.md#web) to connect your app.

## Device identity

The browser stores device keys in IndexedDB. Pairing pins the computer’s public keys to the project. The SDK keeps device secrets off the wire. Scripts running on the same origin can still use the keys while the page is open.

The bytes are those of the [sealed format](../../../../docs/SEALED-FORMAT.md). The cryptographic helpers in `sealed/index.mjs` make no network calls. The three pinned noble packages are MIT licensed. The post-quantum package has no independent audit at this version.

## Tests

From `web/`, run `npm ci`, `npm ci --prefix ../scripts/sealed-vectors` and `npm run test:sealed`. It reads the [test vectors](../../../../scripts/sealed-vectors/README.md) in three browsers, and restarts each in a disposable profile to check what it stored. The packages are not published unless it passes.

It uses the Chrome of the computer, and the Firefox and WebKit of the locked Playwright version. On macOS it makes a disposable keychain in its own disposable home, because WebKit keeps CryptoKeys with one; yours is not used. `node packages/web/test/run-sealed.mjs --vectors-only` reads the vectors alone.
