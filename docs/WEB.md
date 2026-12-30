# Wink on the web

What only some sites need. To add Wink to yours, follow the [installation guide](INSTALLATION.md#web) first.

## Options of the script tag

Wink needs none of these to connect through Wink Cloud from `localhost`.

| In the tag | What it does |
|---|---|
| `data-allow="https://test.example.com"` | Starts at this address too, not only at `localhost`, `127.0.0.1` and names that end in `.localhost`. Write several with a space between them. Each one is whole, with its port if it has one: there are no patterns. |
| `data-project="shop"` | Tells this project from [others at the same address](#several-projects-at-one-address). |
| `data-cloud="https://wink.example.com"` | Uses [a server of your own](INSTALLATION.md#a-server-of-your-own) in place of Wink Cloud. |

`defer`, `async` and `type="module"` work too. A site that changes page without loading it keeps the button. Do not put the folder through a bundler or a plugin that joins or renames scripts: Wink looks for its other files beside `wink.js`.

## What is on screen

A task already says the address of the page. If your agent needs more to know where it is, such as the step of a form, say it each time it changes. Each call replaces the previous values. Leave out personal data and credentials.

```js
window.Wink?.screen({ screen: 'Checkout', step: 'payment' })
```

It only counts once Wink has loaded, which with Next.js is after your page. For a page that reloads by itself, `window.Wink.busy()` says whether the person is drawing, writing or recording, or has a panel of Wink open.

## Several projects at one address

Vite and Next.js use the same port in every project, so two projects often share an address such as `localhost:5173`. The adapter tells them apart by their folder, and each project pairs with its own channel. For Vite the folder is the project's `root`. For Next.js it is the folder where you run the command.

Set `project` to any name when the folder does not say it: you move the project, you want several copies of it to share one pairing, or you start several Next.js apps from one folder.

```js
wink({ project: 'shop' })
```

With Next.js, pass the same options to `wink()` or `winkPages()` in the asset route. With a script tag, the project is the address of Wink’s folder, so two sites in different folders of `localhost` are told apart. Two that take turns at the root of the same port are not: write `data-project` in the tag.

## Pages with a Content Security Policy

A page that sends no `Content-Security-Policy` header needs nothing. One that does has to allow what Wink uses. This policy is enough for Wink. If you use a server of your own, write its address in place of `cloud.trywink.dev`.

```http
Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'self'; font-src 'self'; connect-src 'self' https://cloud.trywink.dev wss://cloud.trywink.dev; img-src data: blob:; media-src blob:
```

Add to your own policy the values it lacks, and only in development. Wink never needs `'unsafe-inline'` or `'unsafe-eval'`, so a nonce or a hash in `script-src` and `style-src` can stay.

| Directive | Why |
|---|---|
| `script-src 'self'` | The overlay and its transport come from your own server. With a nonce, put it on Wink’s script too: `'self'` is then not needed. `'strict-dynamic'` works. |
| `worker-src 'self'` | The compression worker. Without it, attachments go uncompressed. |
| `font-src 'self'` | Its fonts. Without it, the overlay uses the system’s. |
| `connect-src` | Wink Cloud over HTTPS and secure WebSockets. If your own server sends files to another storage, add that origin too. `'self'` is for a page at a local address: Wink reads its styles and images again, to put them in the capture. |
| `img-src data: blob:`, `media-src blob:` | Previews of captures, recordings and voice notes before you send them. |
| `trusted-types wink wink-worker` | Only if your policy has `require-trusted-types-for 'script'` and a list in `trusted-types`. Add both names to the list. |

If your policy stops something of Wink, the browser’s console says it once in a line that starts with `Wink:`, with what to add.

The worker runs WebAssembly. The adapters serve it with a policy of its own that allows it, so your page’s policy does not have to. If your server sends your page’s policy with every file, as many do with a script tag, or a proxy in front of the adapters does, add `'wasm-unsafe-eval'` to `script-src` and `'self'` to `connect-src`.

Pages isolated with `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` work as they are. With a script tag, your server has to send `Cross-Origin-Embedder-Policy` with `transport/generated/pack-worker.js` too. Without it, attachments go uncompressed. When a page forbids styles in its markup, the browser notes it once or twice in the console the first time you open a capture: Wink asks it before it shows the page’s styles in the preview.

If your policy allows scripts by their hash, or your site sends `Integrity-Policy`, a script tag needs the hash of two files. This prints one of them. Run it for `wink-sealed.js` too, and again whenever you change the folder.

```sh
openssl dgst -sha384 -binary wink/wink.js | openssl base64 -A
```

Write the first in the tag and the second in an import map before it. In a `script-src` that goes by hashes, add both and the hash of the import map: `'strict-dynamic'` with a hash is not enough in Chrome and Firefox. A nonce on the script tag needs none of this.

```html
<script type="importmap">{ "integrity": { "/wink/wink-sealed.js": "sha384-…" } }</script>
<script src="/wink/wink.js" integrity="sha384-…" crossorigin></script>
```

## Pages inside a frame

A page inside a frame needs `allow="microphone; display-capture"` on the frame for voice notes and screen recordings. A `Permissions-Policy` header that turns those off does the same. A frame with a `sandbox` needs `allow-scripts allow-same-origin` in it: without the second one the browser gives the page no storage, and it cannot pair.

## Recording on a computer

On a computer, the browser asks what to share the first time you record. Choose this tab or this window, not the whole screen: Wink refuses it when the browser lets it tell. No browser lets a page save that answer, so Wink keeps this tab or window shared for the next recordings. If you choose another by mistake, it is shared only for that recording, and the browser asks again the next time. Sharing ends when the page closes or reloads, when you [hide Wink](INSTALLATION.md#hide-wink), or when you stop it from the browser, which shows its own sign meanwhile.
