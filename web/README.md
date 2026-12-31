# Wink for the web

[Install the published Web packages](../docs/INSTALLATION.md#web) or use the [latest release assets](https://github.com/trywink/wink-sdk/releases/latest).

[Connect your app to Wink Cloud](../docs/INSTALLATION.md#web) with Vite, Next.js or one script tag.

## SDK workspace

| Package         | Where                            | What it is                                               |
| --------------- | -------------------------------- | -------------------------------------------------------- |
| `@trywink/web`  | [`packages/web/`](packages/web/) | Wink for web pages: [its README](packages/web/README.md) |
| `@trywink/vite` | [packages/vite](packages/vite/)  | Vite development plugin                                  |
| `@trywink/next` | [packages/next](packages/next/)  | Next.js development adapter                              |

A site without either copies the folder that [`tag-folder.mjs`](packages/web/tag-folder.mjs) makes and adds one `<script>` tag: see the [HTML example](examples/html/).

See the [Vite example](examples/vite/) and Next.js examples for the [App Router](examples/next-app/) and [Pages Router](examples/next-pages/). Install framework dependencies separately in the example directory.

## SDK tests

You need Node 24 or later and Chrome.

```sh
npm ci
npx playwright install firefox webkit    # optional: the overlay's tests run in these too
npm test                                 # builds wink.js, then tests the transport and the overlay in Chrome
npm run lint
```

Run `swift test` from the repository root to verify the generated [strings and icons](packages/web/README.md#sdk-tests).
