import type { NextApiRequest, NextApiResponse } from "next";

export interface WinkOptions {
  /** The HTTPS origin of a server of your own. By default, Wink Cloud. */
  cloud?: string;
  /** Which project this is. By default, its root folder. */
  project?: string;
}
/** Serves Wink's files from an App Router route. */
export declare function wink(options?: WinkOptions): (request: Request) => Promise<Response>;
/** Serves Wink's files from a Pages Router API route. */
export declare function winkPages(options?: WinkOptions): (request: NextApiRequest, response: NextApiResponse) => Promise<void>;
export default wink;
