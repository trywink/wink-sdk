// Exercise the actual module rules with a minimal build-tool fixture. No engine binaries are loaded.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using UnrealBuildTool;

namespace UnrealBuildTool
{
    public enum UnrealTargetConfiguration { Unknown, Debug, DebugGame, Development, Test, Shipping }
    public enum TargetType { Game, Client, Editor, Server, Program }
    public enum UnrealTargetPlatform { Mac, Win64, Linux, Android, IOS }
    public record ReadOnlyTargetRules(UnrealTargetConfiguration Configuration, TargetType Type, UnrealTargetPlatform Platform);
    public enum StagedFileType { UFS, NonUFS }
    public class StageFiles { public void Add(string path, StagedFileType type) {} }
    public class ModuleRules
    {
        public enum PCHUsageMode { UseExplicitOrSharedPCHs }
        public PCHUsageMode PCHUsage;
        public string ModuleDirectory = AppContext.BaseDirectory;
        public StageFiles RuntimeDependencies = new();
        public List<string> PrivateDependencyModuleNames = new();
        public List<string> PublicFrameworks = new();
        public ModuleRules(ReadOnlyTargetRules target) {}
    }
    public class BuildException : Exception
    {
        public BuildException(string message) : base(message) {}
    }
}

public static class Rules
{
    public static void Main()
    {
        using var descriptor = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Wink.uplugin")));
        var module = descriptor.RootElement.GetProperty("Modules")[0];
        bool Allows(string key, Enum value) => module.GetProperty(key).EnumerateArray().Any(item => item.GetString() == value.ToString());
        int enabled = 0, excluded = 0;
        foreach (var configuration in Enum.GetValues<UnrealTargetConfiguration>())
        foreach (var type in Enum.GetValues<TargetType>())
        foreach (var platform in Enum.GetValues<UnrealTargetPlatform>())
        {
            var target = new ReadOnlyTargetRules(configuration, type, platform);
            bool described = Allows("TargetConfigurationAllowList", configuration) && Allows("TargetAllowList", type)
                && Allows("PlatformAllowList", platform);
            bool compiled;
            try
            {
                var rules = new Wink(target);
                if (rules.PublicFrameworks.Contains("AppKit") != (platform == UnrealTargetPlatform.Mac))
                    throw new Exception("AppKit must be linked only on Mac for " + target);
                compiled = true;
            }
            catch (BuildException)
            {
                compiled = false;
            }
            if (described != compiled) throw new Exception("Descriptor and rules disagree on " + target);
            if (compiled) enabled++;
            else excluded++;
        }
        if (enabled != 27 || excluded != 123) throw new Exception("Unexpected targets");
        Console.WriteLine($"Wink module rules matched the descriptor on all 150 targets ({enabled} enabled, {excluded} excluded).");
    }
}
