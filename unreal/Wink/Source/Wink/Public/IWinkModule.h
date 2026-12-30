#pragma once

#include "CoreMinimal.h"
#include "Modules/ModuleInterface.h"

// Optional development-only integration. Call from the game thread while one game viewport is ready.
class IWinkModule : public IModuleInterface
{
public:
    // Replaces both maps. Screen overrides defaults. Retry failures before sending a new instruction.
    virtual bool SetContext(const TMap<FString,FString>& Defaults, const TMap<FString,FString>& Screen) = 0;
};
