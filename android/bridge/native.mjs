export const android = {};
let frame;
let sequence = 0;

export function listen(onEnvironment, onOutside, onBack) {
  const bridge = window.WinkAndroid;
  bridge.onmessage = ({ data }) => {
    if (data === "back") return onBack();
    if (data === "outside") return onOutside();
    if (data instanceof ArrayBuffer) {
      // The first four bytes identify this read, even when Android declined it and sent no pixels.
      if (frame && data.byteLength >= 4 && new DataView(data).getUint32(0) === frame.id) frame.resolve(data);
      return;
    }
    const environment = JSON.parse(data);
    Object.assign(android, environment);
    onEnvironment(environment);
  };
  bridge.postMessage("ready");
}

// Release the slot on timeout. A late reply belongs only to its original read.
export async function readFrame(video) {
  if (frame) throw Error("Capture already in progress");
  const id = (sequence = sequence === 0x7fffffff ? 1 : sequence + 1);
  let timer;
  try {
    const data = await new Promise((resolve, reject) => {
      frame = { id, resolve };
      timer = setTimeout(() => reject(Error("Capture timed out")), 5000);
      window.WinkAndroid.postMessage((video ? "frame:" : "capture:") + id);
    });
    if (data.byteLength === 4) throw Error("Capture unavailable");
    return new Blob([new Uint8Array(data, 4)], { type: video ? "image/jpeg" : "image/png" });
  } finally {
    clearTimeout(timer);
    frame = null;
  }
}
