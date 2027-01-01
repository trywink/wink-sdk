// Synchronous ABI over asynchronous browser clients. Never retain a WASM heap view.
var WinkUnityBridge = {
  wink_sync_drawings: function () {
    // 2 means the IndexedDB transaction is still pending. Consume its
    // result once before accepting another write.
    if (WinkBridge.drawingSync === undefined) {
      WinkBridge.drawingSync = 2;
      try {
        FS.syncfs(false, function (error) {
          WinkBridge.drawingSync = error ? 0 : 1;
        });
      } catch (_) { WinkBridge.drawingSync = 0; }
    }
    var status = WinkBridge.drawingSync;
    if (status !== 2) delete WinkBridge.drawingSync;
    return status;
  },
  $WinkBridge: {
    event: null,
    image: null,
    text: function (ptr) { return ptr ? UTF8ToString(ptr) : ""; },
    bytes: function (ptr, size) {
      return ptr && size > 0 ? HEAPU8.slice(ptr, ptr + size) : null;
    },
    call: function (media, method, args, failure) {
      try {
        var owner = media ? globalThis["WinkUnityMedia"] : globalThis["WinkUnityClient"];
        if (owner && typeof owner[method] === "function") return owner[method].apply(owner, args);
      } catch (_) { /* Translate browser exceptions at the ABI boundary. */ }
      return failure;
    },
    client: function (method, args) {
      return WinkBridge.call(false, method, args, 0) === 1 ? 1 : 0;
    },
    media: function (method, args, failure) {
      var result = WinkBridge.call(true, method, args, failure);
      return Number.isInteger(result) ? result : failure;
    },
    copy: function (buffer, capacity, value) {
      if (!(value instanceof Uint8Array)) return value === 0 || value === null ? 0 : -1;
      if (!buffer || capacity < value.length) return -value.length;
      HEAPU8.set(value, buffer);
      return value.length;
    },
    reset: function () {
      WinkBridge.event = null;
      WinkBridge.image = null;
    }
  },

  wink_display_axis: function () {
    var orientation = typeof screen !== "undefined" && screen.orientation;
    var type = orientation && orientation.type;
    if (type === "portrait-primary" || type === "portrait-secondary") return 1;
    if (type === "landscape-primary" || type === "landscape-secondary") return 2;
    var angle = typeof window !== "undefined" && window.orientation;
    if (angle === 0 || angle === 180) return 1;
    if (angle === 90 || angle === -90) return 2;
    return 0;
  },

  // The host may choose a backing resolution different from devicePixelRatio.
  wink_canvas_scale: function () {
    var canvas = typeof Module !== "undefined" && Module.canvas;
    if (!canvas || !canvas.width || !canvas.height || !canvas.getBoundingClientRect) return 0;
    var rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return 0;
    for (var scale = 3; scale >= 1; --scale) {
      if (Math.abs(canvas.width - rect.width * scale) <= 1 &&
          Math.abs(canvas.height - rect.height * scale) <= 1) return scale;
    }
    return 0;
  },

  wink_client_open: function (directory, origin) {
    WinkBridge.reset();
    return WinkBridge.client("open", [WinkBridge.text(directory), WinkBridge.text(origin)]);
  },
  wink_client_close: function () {
    WinkBridge.reset();
    WinkBridge.client("close", []);
  },
  wink_client_poll: function (buffer, capacity) {
    if (WinkBridge.event === null) {
      var item = WinkBridge.call(false, "poll", [], false);
      if (item == null) return 0;
      if (typeof item !== "object") return -1;
      try { WinkBridge.event = JSON.stringify(item); } catch (_) { return -1; }
    }
    var json = WinkBridge.event;
    var n = lengthBytesUTF8(json) + 1;
    if (n > capacity) return -n;
    stringToUTF8(json, buffer, capacity);
    WinkBridge.event = null;
    return n;
  },
  wink_client_pair: function (reference, device) {
    return WinkBridge.client("pair", [WinkBridge.text(reference), WinkBridge.text(device)]);
  },
  wink_client_confirm: function (attempt, approved) {
    return WinkBridge.client("confirm", [WinkBridge.text(attempt), approved]);
  },
  wink_client_active: function (active) { return WinkBridge.client("active", [active]); },
  wink_client_refresh: function () { return WinkBridge.client("refresh", []); },
  wink_client_echo: function () { return WinkBridge.client("echo", []); },
  wink_client_alias: function (name, low, high) {
    var revision = high === undefined ? Number(low) : (low >>> 0) + high * 4294967296;
    if (!Number.isSafeInteger(revision) || revision < 0) return 0;
    return WinkBridge.client("alias", [WinkBridge.text(name), revision]);
  },
  wink_client_screen: function (defaults, current) {
    return WinkBridge.client("screen", [WinkBridge.text(defaults), WinkBridge.text(current)]);
  },
  wink_client_action: function (action, target, text, question, option) {
    return WinkBridge.client("action", [WinkBridge.text(action), WinkBridge.text(target), WinkBridge.text(text), WinkBridge.text(question), option]);
  },
  wink_client_send: function (text, png, count) {
    return WinkBridge.client("send", [WinkBridge.text(text), WinkBridge.bytes(png, count)]);
  },
  wink_client_media: function (text, data, count, kind) {
    return WinkBridge.client("media", [WinkBridge.text(text), WinkBridge.bytes(data, count), kind]);
  },
  wink_client_reply_media: function (target, text, question, data, count, kind) {
    return WinkBridge.client("reply_media", [WinkBridge.text(target), WinkBridge.text(text), WinkBridge.text(question), WinkBridge.bytes(data, count), kind]);
  },
  wink_client_capture_voice: function (text, data, count, kind, audio, audioCount) {
    return WinkBridge.client("capture_voice", [WinkBridge.text(text), WinkBridge.bytes(data, count), kind, WinkBridge.bytes(audio, audioCount)]);
  },
  wink_client_reply_capture_voice: function (target, text, question, data, count, kind, audio, audioCount) {
    return WinkBridge.client("reply_capture_voice", [WinkBridge.text(target), WinkBridge.text(text), WinkBridge.text(question), WinkBridge.bytes(data, count), kind, WinkBridge.bytes(audio, audioCount)]);
  },
  wink_client_preview: function (task, data, count, kind) {
    WinkBridge.image = null;
    return WinkBridge.client("preview", [WinkBridge.text(task), WinkBridge.bytes(data, count), kind]);
  },
  wink_client_preview_close: function () {
    WinkBridge.image = null;
    return WinkBridge.client("preview_close", []);
  },
  wink_client_image: function (buffer, capacity) {
    if (!WinkBridge.image) WinkBridge.image = WinkBridge.call(false, "image", [], null);
    var size = WinkBridge.copy(buffer, capacity, WinkBridge.image);
    if (size >= 0 || size < -5000000) WinkBridge.image = null;
    return size;
  },
  wink_client_thumbnail: function (id, size) {
    return WinkBridge.client("thumbnail", [WinkBridge.text(id), size]);
  },
  wink_client_thumbnail_read: function (buffer, capacity) {
    return WinkBridge.copy(buffer, capacity, WinkBridge.call(false, "thumbnail_read", [], null));
  },
  wink_client_glyph: function (text, size, buffer, capacity) {
    if (!buffer || !text || size < 1 || size > 256 || capacity !== 4 * size * size) return 0;
    try {
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      var context = canvas.getContext("2d");
      context.font = Math.floor(size * .82) + "px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(WinkBridge.text(text), size / 2, size / 2, size);
      var rgba = context.getImageData(0, 0, size, size).data;
      var stride = 4 * size;
      for (var y = 0; y < size; ++y)
        HEAPU8.set(rgba.subarray(y * stride, (y + 1) * stride), buffer + (size - y - 1) * stride);
      return 1;
    } catch (_) { return 0; }
  },

  // The decoder stays detached. Unity owns layout, input and the destination texture.
  wink_preview_status: function (position, duration, width, height) {
    var player = WinkBridge.call(true, "preview_element", [], null);
    if (!player || player.error || !position || !duration || !width || !height) return -1;
    HEAP32[position >> 2] = Math.round(player.currentTime * 1000);
    HEAP32[duration >> 2] = Number.isFinite(player.duration) ? Math.round(player.duration * 1000) : 0;
    HEAP32[width >> 2] = player.videoWidth || 0;
    HEAP32[height >> 2] = player.videoHeight || 0;
    return player.paused || player.ended ? 0 : 1;
  },
  wink_preview_control: function (action, milliseconds) {
    var player = WinkBridge.call(true, "preview_element", [], null);
    if (!player || player.error) return 0;
    try {
      if (action === 0) player.pause();
      else if (action === 1) {
        if (player.ended) player.currentTime = 0;
        // A denied autoplay request leaves the play control available for retry.
        player.play().catch(function () {});
      } else if (action === 2 && Number.isFinite(player.duration)) {
        player.currentTime = Math.min(player.duration, Math.max(0, milliseconds / 1000));
      } else return 0;
      return 1;
    } catch (_) { return 0; }
  },
  wink_preview_frame: function (texture, width, height) {
    var player = WinkBridge.call(true, "preview_element", [], null);
    if (!player || player.error || !texture) return -1;
    if (player.seeking || player.readyState < 2 || width !== player.videoWidth || height !== player.videoHeight) return 0;
    try {
      var gl = GLctx, target = GL.textures[texture];
      if (!target || gl.isContextLost()) return -1;
      var bound = gl.getParameter(gl.TEXTURE_BINDING_2D);
      var flipped = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
      try {
        gl.bindTexture(gl.TEXTURE_2D, target);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, player);
        return 1;
      } finally {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipped);
        gl.bindTexture(gl.TEXTURE_2D, bound);
      }
    } catch (_) { return -1; }
  },

  wink_video_available: function () { return WinkBridge.media("video_available", [], 0); },
  wink_video_begin: function (w, h, fps) { return WinkBridge.media("video_begin", [w, h, fps], 0); },
  wink_video_begin_with_voice: function (w, h, fps) { return WinkBridge.media("video_begin_with_voice", [w, h, fps], 0); },
  wink_video_frame: function (rgba, count, elapsed) {
    return WinkBridge.media("video_frame", [WinkBridge.bytes(rgba, count), elapsed], -1);
  },
  wink_video_finish: function (elapsed) { return WinkBridge.media("video_finish", [elapsed], 0); },
  wink_video_poll: function (buffer, capacity) {
    return WinkBridge.copy(buffer, capacity, WinkBridge.call(true, "video_poll", [], -1));
  },
  wink_video_cancel: function () { WinkBridge.media("video_cancel", [], 0); },
  wink_voice_available: function () { return WinkBridge.media("voice_available", [], 0); },
  wink_voice_begin: function () { return WinkBridge.media("voice_begin", [], 0); },
  wink_voice_level: function () { return WinkBridge.media("voice_level", [], -1); },
  wink_voice_next_level: function () { return WinkBridge.media("voice_next_level", [], -1); },
  wink_voice_finish: function () { return WinkBridge.media("voice_finish", [], 0); },
  wink_voice_poll: function (buffer, capacity) {
    return WinkBridge.copy(buffer, capacity, WinkBridge.call(true, "voice_poll", [], -1));
  },
  wink_voice_cancel: function () { WinkBridge.media("voice_cancel", [], 0); }
};

autoAddDeps(WinkUnityBridge, "$WinkBridge");
mergeInto(LibraryManager.library, WinkUnityBridge);
