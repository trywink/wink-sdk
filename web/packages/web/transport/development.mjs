// Only the development bundle imports this entry. Page configuration cannot
// enable LAN HTTP in the release build.
import { createTransport } from "./channel.mjs";
export const sealedTransport = config => createTransport(config, true);
export { referenceChannel, unlinkedTransport } from "./channel.mjs";
