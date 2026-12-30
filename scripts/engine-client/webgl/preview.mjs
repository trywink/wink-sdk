export function viewer(media, emit, lookup) {
  let serial = 0,
    thumb = 0,
    full,
    pixels,
    active;
  function previewClosed() {
    if (active) emit("preview", "closed", active.id, active.tag);
    active = full = null;
  }
  function preview_close() {
    media.preview_close();
    previewClosed();
    return 1;
  }
  function preview(id, input, kind) {
    const file = lookup(id, kind);
    if (!input && !file) return 0;
    preview_close();
    const tag = String(++serial);
    active = { id, tag };
    async function show() {
      const bytes = input || new Uint8Array(await file.arrayBuffer());
      if (active?.tag !== tag) return;
      if (kind === 0) full = bytes;
      else if (!media.preview(bytes, kind)) throw Error();
      emit("preview", kind === 0 ? "image" : "opened", id, tag);
    }
    show().catch(() => {
      if (active?.tag === tag) emit("error", "preview", id, tag);
    });
    return 1;
  }
  function thumbnail(id, size) {
    const file = lookup(id, 0);
    if (!file || !Number.isInteger(size) || size < 1 || size > 512) return 0;
    const number = ++thumb;
    pixels = null;
    createImageBitmap(file)
      .then(image => {
        try {
          if (number !== thumb) return;
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = size;
          const ctx = canvas.getContext("2d");
          const side = Math.min(image.width, image.height);
          ctx.translate(0, size);
          ctx.scale(1, -1);
          ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
          pixels = new Uint8Array(ctx.getImageData(0, 0, size, size).data.buffer);
          emit("thumbnail", "image", id, String(number), { size: String(size) });
        } finally {
          image.close();
        }
      })
      .catch(() => {
        if (number === thumb) emit("error", "thumbnail", id, String(number));
      });
    return 1;
  }
  return {
    preview,
    preview_close,
    previewClosed,
    thumbnail,
    image() {
      const b = full;
      full = null;
      return b ?? null;
    },
    thumbnail_read() {
      const b = pixels;
      pixels = null;
      return b ?? null;
    },
    discard() {
      thumb++;
      pixels = null;
      preview_close();
    },
  };
}
