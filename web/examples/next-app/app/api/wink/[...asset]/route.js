export async function GET(request) {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const { wink } = await import("@trywink/next");
  return wink()(request);
}
