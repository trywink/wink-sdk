// How long things last, in milliseconds.

// The computer is there when its presence is younger than this.
export const LISTENING = 180_000;
// An agent counts as at work for this long after the last thing it did.
export const ATTENDED = 300_000;
// «Done» keeps a day.
export const DAY = 86_400_000;
// One in progress that says nothing for this long is discarded.
export const STALE = DAY;

// Recording deadlines are independent of the upload duration limit.
export const elapsedSeconds = (started, limit) => Math.floor(Math.min(limit, performance.now() - started) / 1000);
export const remaining = (started, limit) => Math.max(0, Math.ceil((started + limit - performance.now()) / 1000));
