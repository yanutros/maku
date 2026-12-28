// Pont avec le cœur Rust (src-tauri/src/tv_core.rs).
#ifndef MAKU_CORE_H
#define MAKU_CORE_H
#include <stdbool.h>

bool maku_start(const char *config, const char *language, void (*save)(const char *json), void (*changed)(void));
void maku_call(const char *command, const char *args, void *context, void (*done)(void *context, const char *answer));

#endif
