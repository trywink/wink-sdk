# Shopping list

Copy this directory outside the SDK workspace. Run these commands from the copy with Node 24 or later.

```sh
npm install -D @trywink/vite@latest
npm test
npm run build
```

The test uses a placeholder address and needs no account. The production build contains only the shopping list. To pair a device during development, run `npm run dev`. The page connects through Wink Cloud.
