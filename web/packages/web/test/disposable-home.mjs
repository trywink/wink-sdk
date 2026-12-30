// A home for a browser of the tests, which goes with it: its profile and, on a Mac, a keychain of its own.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const isMac = process.platform === "darwin";

// WebKit keeps CryptoKeys wrapped with a key of the default keychain. A new home has no keychain, and macOS waits for
// somebody to make one. The person's is not in this home's list.
async function makeKeychain(root, env) {
  const security = (...args) => execFileSync("/usr/bin/security", args, { env, encoding: "utf8" }).trim();
  await mkdir(join(root, "Library/Preferences"), { recursive: true });
  if (security("list-keychains", "-d", "user")) throw new Error("The disposable home sees a keychain that is not its own");
  const keychain = join(root, "disposable.keychain-db");
  security("create-keychain", "-p", crypto.randomUUID(), keychain);
  security("list-keychains", "-d", "user", "-s", keychain);
  security("default-keychain", "-d", "user", "-s", keychain);
}

export async function disposableHome(name) {
  const root = await mkdtemp(join(tmpdir(), name + "-"));
  const env = { ...process.env, HOME: root, CFFIXED_USER_HOME: root };
  return {
    root,
    env,
    async prepare() {
      if (isMac) await makeKeychain(root, env);
    },
    async remove() {
      // macOS may add a deny-delete ACL to Downloads inside the disposable home. A browser that is still closing deletes files
      // meanwhile, and `chmod` says that they are not there: what cannot be deleted fails in `rm`.
      if (isMac) spawnSync("chmod", ["-RN", root]);
      await rm(root, { force: true, recursive: true });
    },
  };
}
