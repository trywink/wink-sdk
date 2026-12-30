// The web SDK's API.

export interface Wink {
  /** Start Wink Cloud. Pairing resolves the channel and its owning account. */
  start(config: {
    cloud: string;
    /** Which project this page is, when several share an address. Each has its own channel. */
    project?: string;
  }): Promise<void>;
  /** `task`: a new task, once started. Resolves to its id (null when refused). */
  task(text: string, options?: { files?: Blob[] }): Promise<string | null>;
  /** `reply`: a reply in task `id`'s conversation — more to it, or the answer to its question. Resolves to its id. */
  reply(id: string, text: string, options?: { files?: Blob[] }): Promise<string | null>;
  /** What is on screen now, for the agent: sent with every task (it replaces the last). */
  screen(metadata: Record<string, unknown>): void;
  /** Where the fonts are, when not beside wink.js. */
  fonts: string | null;
  /** Whether the user is drawing, composing, recording or has the queue open. */
  busy(): boolean;
}

export declare const Wink: Wink;
export default Wink;

declare global {
  interface Window {
    Wink: Wink;
  }
}
