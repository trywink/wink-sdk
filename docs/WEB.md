# Wink on the web

[Install the published Web packages](INSTALLATION.md#web) for Vite, Next.js or a script tag.

Start with the [installation guide](INSTALLATION.md#web) for Vite, Next.js or a plain script tag. On `localhost`, Wink connects to Wink Cloud without extra settings.

- [Allow another origin](#options-of-the-script-tag) or [separate projects on the same port](#several-projects-at-one-address).
- [Tell your agent which screen is open](#what-is-on-screen).
- [Check your security policy](#pages-with-a-content-security-policy) or [set permissions for a frame](#pages-inside-a-frame).
- [Record a tab or window](#recording-on-a-computer).

## Options of the script tag

Keep the contents of the Wink folder together. Wink looks for its other files next to `wink.js`, so exclude the folder from bundlers and plugins that merge or rename scripts.

Add only the attributes you need.

- **Allow a test site.** `data-allow="https://test.example.com"` adds an origin to the defaults of `localhost`, `127.0.0.1` and names ending in `.localhost`. Separate multiple origins with spaces. Include the port when applicable. Wildcards and patterns don’t work.
- **Name a project.** `data-project="shop"` distinguishes [projects at the same address](#several-projects-at-one-address).
- **Use your own server.** `data-cloud="https://wink.example.com"` points Wink at [your server](INSTALLATION.md#a-server-of-your-own) instead of Wink Cloud.

The script supports `defer`, `async` and `type="module"`. The button stays visible when your site changes pages without a full reload.

## What is on screen

Each task already includes the page URL. If several steps share that URL, you can tell your agent which step is open.

```js
window.Wink?.screen({ screen: 'Checkout', step: 'payment' })
```

Call this after Wink loads and again each time the step changes. In Next.js, Wink loads after the page. Each call replaces the previous values. Leave out personal data and credentials.

If your page reloads automatically, check `window.Wink.busy()` first. It returns true while someone is drawing, writing, recording or has a Wink panel open.

## Several projects at one address

Two projects can take turns at the same address, such as `localhost:5173`. Each can pair with its own channel. By default, Wink identifies the project by its folder.

- **Vite** uses the project’s `root`.
- **Next.js** uses the folder where you run the command.
- **A script tag** uses the URL of the Wink folder. Different folders on `localhost` give you separate pairings. If two sites take turns at the root of the same port, set `data-project` on each script tag.

Set `project` to a stable name if you move a project, want several copies to share a pairing or run several Next.js apps from one folder.

```js
wink({ project: 'shop' })
```

For Next.js, pass the same options to `wink()` or `winkPages()` in the asset route.

## Pages with a Content Security Policy

If your site sends no `Content-Security-Policy` header, you can skip this section. Otherwise, check the browser console for a message starting with `Wink:`. Wink reports each blocked resource once and suggests what to add.

### Allow the resources Wink uses

Use this example as a reference. Add only the missing values to your development policy. If you host your own server, replace `cloud.trywink.dev` with its address.

```http
Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'self'; font-src 'self'; connect-src 'self' https://cloud.trywink.dev wss://cloud.trywink.dev; img-src data: blob:; media-src blob:
```

Wink needs neither `'unsafe-inline'` nor `'unsafe-eval'`. Keep your nonces and hashes in `script-src` and `style-src`.

| Directive | What it allows |
|---|---|
| `script-src 'self'` | Loads the overlay and transport from your server. If you use a nonce, add it to Wink’s script too. You can then omit `'self'` for that script. `'strict-dynamic'` works. |
| `worker-src 'self'` | Runs the compression worker. Without it, Wink sends attachments uncompressed. |
| `font-src 'self'` | Loads Wink’s fonts. Without it, the overlay uses system fonts. |
| `connect-src` | Connects to Wink Cloud over HTTPS and secure WebSockets. If your server uploads files to separate storage, include that origin too. On local pages, `'self'` lets Wink read styles and images again for captures. |
| `img-src data: blob:`, `media-src blob:` | Shows previews of captures, recordings and voice notes before you send them. |
| `trusted-types wink wink-worker` | Add both names only if your policy sets `require-trusted-types-for 'script'` and lists allowed policies in `trusted-types`. |

### If attachments arrive uncompressed

Check the policy on the worker itself. It runs WebAssembly, and the adapters serve it with its own policy. Your page doesn’t need to allow WebAssembly separately.

- If your server or proxy applies the page policy to every file, including the worker, add `'wasm-unsafe-eval'` to `script-src` and `'self'` to `connect-src` for the worker. This can happen when you use a script tag.
- Pages isolated with `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` work with the adapters as configured. With a script tag, also send `Cross-Origin-Embedder-Policy` for `transport/generated/pack-worker.js`. Otherwise, attachments go uncompressed.

### If the console reports blocked styles

When your policy forbids inline styles, the browser may log one or two messages the first time you open a capture. Wink checks whether it can show the page’s styles in the preview.

### If your site requires script hashes

For a script tag with hash-based `script-src` or `Integrity-Policy`, calculate hashes for both `wink.js` and `wink-sealed.js`. Run this command once per file, changing the filename for the second run. Repeat whenever you update the Wink folder.

```sh
openssl dgst -sha384 -binary wink/wink.js | openssl base64 -A
```

Put the `wink.js` hash on the script tag. Put the `wink-sealed.js` hash in an import map **before** that tag.

```html
<script type="importmap">{ "integrity": { "/wink/wink-sealed.js": "sha384-…" } }</script>
<script src="/wink/wink.js" integrity="sha384-…" crossorigin></script>
```

For hash-based `script-src`, include both hashes and the hash of the import map. In Chrome and Firefox, `'strict-dynamic'` with a single hash is insufficient. If you use a nonce on the script tag, you can skip these hash steps.

## Pages inside a frame

- **Voice notes and screen recording.** Set `allow="microphone; display-capture"` on the frame. Check that the `Permissions-Policy` header permits both features.
- **Pairing.** A sandboxed frame needs `allow-scripts allow-same-origin` in its `sandbox` attribute. Without `allow-same-origin`, the browser denies access to storage and the frame can’t pair.

## Recording on a computer

Choose **the current tab or window** when the browser asks what to share. Wink refuses the entire screen when the browser identifies it as such.

Browsers don’t let pages save that choice. Wink keeps the current tab or window shared between recordings, and the browser shows a sharing indicator. If you pick another tab or window by mistake, Wink shares it for that recording only. The browser asks again next time.

To stop sharing, use the browser’s sharing controls, [hide Wink](INSTALLATION.md#hide-wink), close the page or reload it.
