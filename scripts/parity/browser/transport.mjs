// Served only on the second visit, in place of the sealed transport. No credentials or live pairing.
export function sealedTransport({ channel, relay }) {
  const calls = (window.parityTransport = { channel, relay, connected: false, writes: [] });
  const reject = verb => () => {
    calls.writes.push(verb);
    throw new Error("Unexpected transport call: " + verb);
  };
  return {
    connect(receive) {
      calls.connected = true;
      receive({ pairing: "paired", link: { reached: false } });
      if (window.parityOnline === true) receive({ link: { reached: true }, host: { connected: true } });
    },
    refresh: async () => false,
    send: reject("send"),
    edit: reject("edit"),
    withdraw: reject("withdraw"),
  };
}
