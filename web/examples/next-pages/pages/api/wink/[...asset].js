export default async function handler(req, res) {
  if (process.env.NODE_ENV === "development") {
    const { winkPages } = await import("@trywink/next");
    return winkPages()(req, res);
  }
  return res.status(404).end();
}
