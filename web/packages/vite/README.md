# Wink for Vite

Point at your page, say what to change, and your own coding agent does it on your computer. Wink appears while you develop, and stays out of production builds and previews. It works with React, Vue, Svelte and Solid. SvelteKit, Nuxt, Astro and others that write their own HTML also need [one tag](../../../docs/INSTALLATION.md#vite).

```sh
npm install -D @trywink/vite
```

```js
// vite.config.js
import wink from "@trywink/vite";

export default { plugins: [wink()] };
```

Then [pair your browser](../../../docs/INSTALLATION.md#pair-your-device) with your computer. The [installation guide](../../../docs/INSTALLATION.md#vite) has the details, and there is a [complete example](../../examples/vite/README.md).

Wink is free for people without employees and for nonprofit organizations. A company may try it for 15 days and then needs a commercial license: write to [hola@trywink.dev](mailto:hola@trywink.dev). The [license](../../../LICENSE.md) has the exact terms.
