#if UNITY_EDITOR
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using PackageInfo = UnityEditor.PackageManager.PackageInfo;

namespace TryWink
{
    internal sealed class WinkWebAssets : BuildPlayerProcessor
    {
        public override void PrepareForBuild(BuildPlayerContext context)
        {
            var options = context.BuildPlayerOptions;
            if (options.target != BuildTarget.WebGL || (options.options & BuildOptions.Development) == 0) return;

            var package = PackageInfo.FindForAssembly(typeof(WinkWebAssets).Assembly);
            if (package == null || !File.Exists(Path.Combine(package.resolvedPath, "Plugins/WebGL/WinkUnityClient.jspre"))) return;

            var folder = Path.Combine(package.resolvedPath, "Generated~/WebGL");
            foreach (var file in new[] { "pack-worker.mjs", "wink_transfer.wasm", "LICENSE", "THIRD_PARTY_NOTICES.md" })
                context.AddAdditionalPathToStreamingAssets(Path.Combine(folder, file), "Wink/" + file);
        }
    }
}
#endif
