#if UNITY_EDITOR_OSX || (UNITY_STANDALONE_OSX && DEVELOPMENT_BUILD && !UNITY_EDITOR)
using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
#if UNITY_EDITOR
using UnityEditor;
#endif

// Copy to Assets in a disposable macOS arm64 consumer with the packaged UPM tarball.
public static class MacClientBuild
{
    [DllImport("WinkClient")]
    private static extern int wink_client_glyph(string text, int size, [Out] byte[] bytes, int capacity);

    // Call in the Editor and in the built development player. No channel or permission is needed.
    public static void CheckNative()
    {
        var pixels = new byte[32 * 32 * 4];
        if (wink_client_glyph("W", 32, pixels, pixels.Length) != 1 || !Array.Exists(pixels, b => b != 0))
            throw new InvalidOperationException("The native client did not render a glyph.");
    }

#if UNITY_EDITOR
    public static void CheckImporter()
    {
        const string path = "Packages/dev.trywink.unity/Plugins/macOS/libWinkClient.dylib";
        var plugin = PluginImporter.GetAllImporters().Single(p => p.assetPath == path);
        if (!plugin.GetCompatibleWithEditor() || plugin.GetEditorData("OS") != "OSX" ||
            plugin.GetEditorData("CPU") != "ARM64" || plugin.GetCompatibleWithAnyPlatform() ||
            !plugin.GetCompatibleWithPlatform(BuildTarget.StandaloneOSX) ||
            plugin.GetPlatformData(BuildTarget.StandaloneOSX, "CPU") != "ARM64" ||
            plugin.GetCompatibleWithPlatform(BuildTarget.StandaloneWindows64) ||
            plugin.GetCompatibleWithPlatform(BuildTarget.StandaloneLinux64) ||
            plugin.GetCompatibleWithPlatform(BuildTarget.WebGL))
            throw new InvalidOperationException("Unexpected WinkClient import targets.");
    }

    // Pass a fresh .app directory for each build, including the final non-development build.
    public static void CheckPlayer(string app, bool development)
    {
        if (!Directory.Exists(Path.Combine(app, "Contents", "MacOS"))) throw new DirectoryNotFoundException(app);
        int clients = 0;
        foreach (var file in Directory.EnumerateFiles(app, "*", SearchOption.AllDirectories))
        {
            string name = Path.GetFileName(file);
            if (string.Equals(name, "libWinkClient.dylib", StringComparison.OrdinalIgnoreCase)) clients++;
            if (!development && string.Equals(name, "TryWink.Unity.dll", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Managed Wink code in final build.");
        }
        if (clients != (development ? 1 : 0)) throw new InvalidOperationException("Unexpected native clients in " + app);
    }
#endif
}
#endif
