// The overlay with a look at its state from the page, for the tests (source.mjs).
import "../src/main.js";
import { composing } from "../src/card.js";
import { strokes } from "../src/draw.js";
import { showingQueue } from "../src/inbox.js";
import { sentList } from "../src/list.js";
import { open } from "../src/mark.js";
import { anchor } from "../src/panels.js";
import { recording } from "../src/record.js";
import { send } from "../src/send.js";
import { store } from "../src/store.js";
import { flushUnsent } from "../src/flush.js";
import { refresh } from "../src/sync.js";
import { prune } from "../src/prune.js";
import { replying } from "../src/talk.js";
import { hiddenNow, setHidden } from "../src/visibility.js";
import { voice } from "../src/voice.js";

window.__state = () => ({
  showingQueue,
  anchor,
  composing,
  open,
  replying: !!replying,
  hidden: hiddenNow,
  recording: !!recording,
  voice: !!voice,
});
window.__overlay = { send, refresh, flushUnsent, store, rows: () => sentList(), setHidden, stroke: points => strokes.push(points), prune };
