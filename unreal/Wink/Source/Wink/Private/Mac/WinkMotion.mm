#include "WinkBuild.h"

#if WINK_DEVELOPMENT && PLATFORM_MAC
#include "Mac/MacSystemIncludes.h"

bool WinkMacAllowsMotion()
{
    NSWorkspace* Workspace = [NSWorkspace sharedWorkspace];
    return !Workspace.accessibilityDisplayShouldReduceMotion && !Workspace.isVoiceOverEnabled;
}
#endif
