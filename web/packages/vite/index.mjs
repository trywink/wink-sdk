// The server helper stays outside config evaluation and the application's module graph.
export function wink(options) {
  let src;
  return {
    name: "@trywink/vite",
    apply: "serve",
    async configureServer(server) {
      const { winkDev, scriptPath } = await import("../web/dev-server.mjs");
      const middleware = winkDev({ ...options, project: options?.project ?? server.config.root });
      server.middlewares.use((req, res, next) => {
        middleware(req, res, next).catch(next);
      });
      src = scriptPath;
    },
    transformIndexHtml(_html, context) {
      if (!context.server || !src) return;
      return [{ tag: "script", attrs: { defer: true, src }, injectTo: "head" }];
    },
  };
}

export default wink;
