// Starts Wink with the settings of its adapter or its tag, and links the page with a channel.
import { Wink } from "./api.js";
import { restoreDelivery } from "./delivery.js";
import { mount } from "./overlay.js";
import { PageChannels } from "./page-channels.js";
import { tell, watchPolicy } from "./page-policy-advice.js";
import { ProjectLink } from "./project-link.js";
import { SCRIPT } from "./script.js";
import { SENT, WAITING, readLocal, store } from "./store.js";
import { running } from "./tag.js";
import { L } from "./text.js";

export async function start(config) {
  window.Wink = window[running] ??= Wink;
  if (window.Wink !== Wink) return;
  if (!config || typeof config !== "object") throw new Error("Expected Wink Cloud settings");
  const { cloud, project } = config;
  watchPolicy(cloud);
  if (window.origin === "null")
    tell("this page is in a frame with a sandbox, where the browser keeps nothing. Add allow-same-origin to the frame's sandbox.");
  const link = cloud === undefined ? null : new ProjectLink(cloud, project);
  const entries = link ? { cloud: { relay: cloud, channel: await link.restore() } } : config.channels || {};
  if (!Object.keys(entries).length) return;

  const isSealed = entry => !!entry?.relay && !!entry.channel;
  const needsSealed = !!cloud || Object.values(entries).some(isSealed);
  const channels = new PageChannels(entries, { cloud, link, sealed: needsSealed ? await loadSealed() : null });
  const unrecovered = new Set();
  for (const ch of channels.sealedChannels()) {
    try {
      await restoreDelivery(ch);
    } catch {
      // The local queue may still contain rows already delivered. Don't reconnect it until a reload can repair it.
      unrecovered.add(ch);
      tell("A saved delivery could not be restored. Check browser storage and reload to reconnect that channel.");
    }
  }
  await restoreSent();
  mount(settingsOf(channels, link, config, unrecovered));
}

const loadSealed = () => (Wink.loadSealed ? Wink.loadSealed() : import(new URL("wink-sealed.mjs", SCRIPT).href));

// The app cleared localStorage since the last visit: what had not gone is still in IndexedDB.
async function restoreSent() {
  if (readLocal(SENT) !== null) return;
  const rows = await store.get(WAITING);
  try {
    if (rows?.length) localStorage.setItem(SENT, JSON.stringify(rows));
  } catch {
    // Full.
  }
}

// What the overlay asks of the page's channels (config.js).
function settingsOf(channels, link, config, unrecovered) {
  const presence = Object.create(null);
  const channel = () => channels.current();
  return {
    bind: link ? (reference, via, previous) => channels.bind(reference, via, previous) : null,
    linkedElsewhere: link ? id => link.isElsewhere(id) : undefined,
    unbound: () => !!link && !channels.entry(channel())?.channel,
    front: (!link && config.front) || {},
    channel,
    transport: ch => (unrecovered.has(ch) ? null : channels.transport(ch)),
    channelID: ch => channels.entry(ch)?.channel,
    sealed: ch => !!channels.entry(ch)?.relay,
    agentName: (ch = channel()) => presence[ch]?.agent || channels.entry(ch)?.agent?.name || L("your agent"),
    presenceOf: ch => presence[ch],
    setPresence: (ch, value) => {
      presence[ch] = value;
    },
  };
}
