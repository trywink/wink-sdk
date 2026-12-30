// Starts Wink as soon as the app loads it, so the app needs no code of its own: linking the package is enough. The
// Swift side waits for the first active scene.
#include <TargetConditionals.h>
#include "WinkLoader.h"

#if TARGET_OS_IOS
extern void wink_autostart(void);

__attribute__((constructor)) static void wink_load(void) {
    wink_autostart();
}
#endif
