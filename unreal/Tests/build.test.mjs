import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const plugin = fileURLToPath(new URL("../Wink/", import.meta.url));
const source = join(plugin, "Source/Wink/Private");

test("only desktop development games, clients and editors may load Wink", async () => {
  const descriptor = JSON.parse(await readFile(join(plugin, "Wink.uplugin"), "utf8"));
  assert.equal(descriptor.EnabledByDefault, false);
  assert.equal(descriptor.CanContainContent, false);
  assert.deepEqual(descriptor.Modules, [
    {
      Name: "Wink",
      Type: "RuntimeNoCommandlet",
      LoadingPhase: "PostEngineInit",
      PlatformAllowList: ["Win64", "Mac", "Linux"],
      TargetAllowList: ["Editor", "Game", "Client"],
      TargetConfigurationAllowList: ["Debug", "DebugGame", "Development"],
    },
  ]);
  assert.deepEqual(descriptor.SupportedTargetPlatforms, descriptor.Modules[0].PlatformAllowList);
  assert.ok(!(await readdir(plugin)).some(name => ["Generated", "Tools", "Content"].includes(name)));
  // Build.cs stages only the fonts required by Slate, with their licences.
  assert.deepEqual(await readdir(join(plugin, "Resources")), ["Fonts"]);
  assert.deepEqual((await readdir(join(plugin, "Resources/Fonts"))).sort(), [
    "Inter-Medium.ttf",
    "Inter-Regular.ttf",
    "Inter-SemiBold.ttf",
    "LICENSE-Inter.txt",
    "LICENSE-SpaceGrotesk.txt",
    "SpaceGrotesk-Bold.ttf",
  ]);
});

test("C++ guards remove the entire module on excluded targets even if it is compiled directly", async t => {
  const root = await mkdtemp(join(tmpdir(), "wink-rules-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  // The disabled translation units need no engine declarations. Only Unreal's build macros are supplied here.
  await writeFile(join(root, "CoreMinimal.h"), "");
  await writeFile(join(root, "probe.cpp"), '#include "WinkBuild.h"\n#if WINK_DEVELOPMENT\nactive\n#endif\n');
  const units = (await readdir(source)).filter(name => name.endsWith(".cpp")).map(name => join(source, name));
  assert.ok(units.length >= 2);
  const preprocess = async (files, defines) => {
    const args = ["-E", "-P", "-I", root, "-I", source, ...defines.split(" ").map(name => "-D" + name + "=1"), ...files];
    const { stdout } = await promisify(execFile)(process.env.CXX || "c++", args);
    return stdout.trim();
  };
  for (const platform of ["PLATFORM_MAC", "PLATFORM_WINDOWS", "PLATFORM_LINUX"]) {
    for (const mode of ["UE_BUILD_DEVELOPMENT", "UE_BUILD_DEBUG"]) {
      assert.equal(await preprocess([join(root, "probe.cpp")], platform + " " + mode), "active");
    }
  }
  for (const flags of [
    "PLATFORM_MAC UE_BUILD_SHIPPING",
    "PLATFORM_WINDOWS UE_BUILD_TEST",
    "PLATFORM_LINUX UE_BUILD_DEVELOPMENT UE_BUILD_SHIPPING",
    "PLATFORM_MAC UE_BUILD_DEVELOPMENT UE_BUILD_TEST",
    "PLATFORM_MAC UE_BUILD_DEVELOPMENT UE_SERVER",
    "PLATFORM_LINUX UE_BUILD_DEBUG IS_PROGRAM",
    "PLATFORM_IOS UE_BUILD_DEVELOPMENT",
    "PLATFORM_ANDROID UE_BUILD_DEBUG",
    "PLATFORM_MAC",
  ]) {
    assert.equal(await preprocess(units, flags), "", flags);
  }
});
