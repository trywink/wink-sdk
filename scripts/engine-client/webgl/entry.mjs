import { createMedia } from "./media.mjs";
import { client } from "./client.mjs";
import { sealedTransport, referenceChannel, unlinkedTransport } from "wink-web/transport/channel.mjs";
import { channelStore } from "wink-web/transport/store.mjs";
import { newID, setClockOffset } from "wink-web/src/ids.js";
import { outcomeOf } from "wink-web/src/transport.js";
const media = createMedia(
  () => Module.canvas,
  () => api.previewClosed(),
);
const api = client({
  sealedTransport,
  referenceChannel,
  unlinkedTransport,
  channelStore,
  newID,
  setClockOffset,
  outcomeOf,
  media,
});
globalThis.WinkUnityClient = api;
globalThis.WinkUnityMedia = media;
