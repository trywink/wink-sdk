// An image or a font of the page, read and made lighter.

// A larger image, in bytes, is made lighter, and stays out when it is not on screen.
export const HEAVY = 2e5;
const RASTER = /^image\/(png|jpeg|webp|avif|bmp)$/;
const FONT_FILE = /\.(woff2?|[ot]tf)$/i;
// How servers call a font that they do not know.
const UNKNOWN_TYPE = /^(application\/(octet-stream|(x-)?font.*))?$/;

export async function fileAt(address, maxBytes, signal) {
  const answer = await fetch(address, { signal, cache: "force-cache" });
  const type = typeOf(answer, address);
  const reader = answer.body.getReader();
  const refuse = () => {
    reader.cancel().catch(() => {});
    throw Error("Not an image or a font, or too large");
  };
  const isWanted = answer.ok && /^(image|font)\/[\w.+-]+$/.test(type);
  if (!isWanted || Number(answer.headers.get("content-length")) > maxBytes) refuse();
  const parts = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > maxBytes) refuse();
    parts.push(part.value);
  }
  return new Blob(parts, { type });
}

function typeOf(answer, address) {
  const type = (answer.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const font = new URL(address).pathname.match(FONT_FILE);
  return font && UNKNOWN_TYPE.test(type) ? "font/" + font[1].toLowerCase() : type;
}

export const canLighten = blob => blob.size > HEAVY && RASTER.test(blob.type);

// In fewer bytes, and in no more pixels than are seen: WebP where the browser writes it.
export async function lighter(from, type, maxWidth) {
  const image = from instanceof Blob ? await createImageBitmap(from) : from;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const scale = Math.min(1, maxWidth / width);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close?.();
  const encoded = type => new Promise(resolve => canvas.toBlob(resolve, type, 0.8));
  let blob = await encoded("image/webp");
  if (blob?.type !== "image/webp" && type === "image/jpeg") blob = await encoded("image/jpeg");
  return { blob, width: canvas.width };
}

export const dataOf = blob =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

export const widthOf = data =>
  new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth);
    image.onerror = () => resolve(0);
    image.src = data;
  });

// One that does not go keeps its size, so that the rest stays in its place.
export const emptyImage = ([width, height]) =>
  "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`);
