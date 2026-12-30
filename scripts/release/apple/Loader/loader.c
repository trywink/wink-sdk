// A direct reference keeps the framework linked even when the app calls no API.
#if WINK_DEBUG
extern void wink_debug_start(void);
__attribute__((constructor)) static void wink_load(void) { wink_debug_start(); }
#else
extern void wink_autostart(void);
__attribute__((constructor)) static void wink_load(void) { wink_autostart(); }
#endif
