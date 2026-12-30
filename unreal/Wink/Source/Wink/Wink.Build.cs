using UnrealBuildTool;

public class Wink : ModuleRules
{
    public Wink(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        bool development = Target.Configuration == UnrealTargetConfiguration.Debug
            || Target.Configuration == UnrealTargetConfiguration.DebugGame
            || Target.Configuration == UnrealTargetConfiguration.Development;
        bool game = Target.Type == TargetType.Editor || Target.Type == TargetType.Game || Target.Type == TargetType.Client;
        bool desktop = Target.Platform == UnrealTargetPlatform.Win64
            || Target.Platform == UnrealTargetPlatform.Mac || Target.Platform == UnrealTargetPlatform.Linux;
        if (!development || !game || !desktop)
        {
            throw new BuildException("Wink is only available in desktop development targets. Remove any unconditional dependency on Wink.");
        }
        PrivateDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore", "ApplicationCore", "Slate", "SlateCore", "Projects", "Json", "ImageWrapper", "RenderCore", "RHI" });
        RuntimeDependencies.Add("$(PluginDir)/Resources/Fonts/...", StagedFileType.UFS);
        if (Target.Platform == UnrealTargetPlatform.Mac)
        {
            PublicFrameworks.Add("AppKit");
            string client = System.IO.Path.GetFullPath(System.IO.Path.Combine(ModuleDirectory, "../../Binaries/Mac/libWinkClient.dylib"));
            if (System.IO.File.Exists(client))
                RuntimeDependencies.Add(client, StagedFileType.NonUFS);
        }
    }
}
