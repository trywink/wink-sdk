#if UNITY_EDITOR
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;

namespace TryWink
{
    // Assembly constraints exclude managed code, but Unity copies native plug-ins independently.
    internal sealed class ClientBuild : IPreprocessBuildWithReport, IPostprocessBuildWithReport
    {
        public int callbackOrder => 0;

        private static bool Development(BuildReport report) =>
            (report.summary.options & BuildOptions.Development) != 0;

        private static BuildTarget? Platform(string path)
        {
            switch (Path.GetFileName(path).ToLowerInvariant())
            {
                case "libwinkclient.dylib": return BuildTarget.StandaloneOSX;
                case "winkunityclient.jspre":
                case "winkunitybridge.jslib": return BuildTarget.WebGL;
                default: return null;
            }
        }

        public void OnPreprocessBuild(BuildReport report)
        {
            foreach (var plugin in PluginImporter.GetAllImporters())
            {
                var platform = Platform(plugin.assetPath);
                if (!platform.HasValue) continue;
                bool include = Development(report) && report.summary.platform == platform.Value;
                plugin.SetIncludeInBuildDelegate(_ => include);
            }
        }

        public void OnPostprocessBuild(BuildReport report)
        {
            if (Development(report)) return;
            foreach (var file in report.GetFiles())
                if (Platform(file.path).HasValue)
                    throw new BuildFailedException("WinkClient was included in a release build. Remove the plug-in before distributing.");
        }
    }
}
#endif
