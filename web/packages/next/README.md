# Wink for Next.js

Point at your page, say what to change, and your own coding agent does it on your computer. Wink appears while you develop, and stays out of production.

```sh
npm install -D @trywink/next@latest
```

It takes a setting, a route and a script tag: follow the [installation guide](https://github.com/trywink/wink-sdk/blob/main/docs/INSTALLATION.md#nextjs). There is a complete example for the [App Router](https://github.com/trywink/wink-sdk/blob/main/web/examples/next-app/app/layout.jsx) and another for the [Pages Router](https://github.com/trywink/wink-sdk/blob/main/web/examples/next-pages/pages/_app.jsx).

Wink is free for people without employees and for nonprofit organizations. A company may try it for 15 days and then needs a commercial license: write to [hola@trywink.dev](mailto:hola@trywink.dev). The [license](https://github.com/trywink/wink-sdk/blob/main/LICENSE.md) has the exact terms.

## SDK tests

Run `npm test -w @trywink/next` from `web/`. The suite checks both routing APIs and verifies that the page loads Wink only in development.

For either example, run `npm run build` in its directory. Check that production pages never request the Wink script and that the asset route returns HTTP 404.
