export default async function handler(req, res) {
  if (process.env.NODE_ENV !== "development") return res.status(404).end();
  const { winkPages } = await import("@trywink/next");
  return winkPages()(req, res);
}
