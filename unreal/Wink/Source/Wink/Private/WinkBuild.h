#pragma once

#include "CoreMinimal.h"

// The plugin and project descriptors omit this module from Test and Shipping targets as well.
#define WINK_DEVELOPMENT ((UE_BUILD_DEBUG || UE_BUILD_DEVELOPMENT) && !UE_BUILD_TEST && !UE_BUILD_SHIPPING \
    && !UE_SERVER && !IS_PROGRAM && (PLATFORM_MAC || PLATFORM_WINDOWS || PLATFORM_LINUX))
