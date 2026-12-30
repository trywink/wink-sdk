import type { Plugin } from "vite";
export declare function wink(options?: {
  /** The HTTPS origin of a server of your own. By default, Wink Cloud. */
  cloud?: string;
  /** Which project this is. By default, its root folder. */
  project?: string;
}): Plugin;
export default wink;
