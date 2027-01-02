export async function GET(request) {
  if (process.env.NODE_ENV === "development") {
    const { wink } = await import("@trywink/next");
    return wink()(request);
  }
  return new Response(null, { status: 404 });
}
