// What leaves for the computer: tasks, their edits and their withdrawals, one at a time for each task in all the tabs.
import { Delivery } from "./delivery.mjs";
import { outcome } from "./outcome.mjs";

export function outbox(ctx) {
  const { store, request } = ctx;
  const locked = (id, action) => store.lock("send:" + id, action);
  const deliver = (manifest, files, options) => locked(manifest.id, () => new Delivery(ctx, manifest, files, options).run());

  return {
    // The overlay never passes a text that is too long to `send` or `edit`. Here only an envelope that was already attempted passes the
    // limit.
    replayLongText: (manifest, files, edit) => deliver(manifest, files, { edit }),
    send: (manifest, files, previousID) => deliver(manifest, files, { previousID }),
    edit: (manifest, files) => deliver(manifest, files, { edit: true }),
    withdraw: id =>
      locked(id, async () => {
        try {
          await request("/envelopes/" + id, "DELETE");
          return "accepted";
        } catch (error) {
          return outcome(error, { id, withdrawal: true, pairedAt: ctx.pin.pairedAt });
        }
      }),
  };
}
