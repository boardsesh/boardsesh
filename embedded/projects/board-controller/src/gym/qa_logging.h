#pragma once

// Force-included only in gym fixture builds, before NimBLE or Arduino headers.
// NimBLE 2.5.2 defaults to NONE only if sdkconfig has not already set a level.
// Arduino's selected ESP32-S3 SDK defines INFO unconditionally, so a command-line
// -D is overwritten. Include it first and override the host level afterwards.
#include <sdkconfig.h>
#undef CONFIG_BT_NIMBLE_LOG_LEVEL
#define CONFIG_BT_NIMBLE_LOG_LEVEL 5

// sdkconfig also overrides command-line radio sizing. NimBLE counts extended
// advertising instances *in addition to* instance zero. No periodic sync here.
#undef CONFIG_BT_NIMBLE_MAX_EXT_ADV_INSTANCES
#define CONFIG_BT_NIMBLE_MAX_EXT_ADV_INSTANCES 3
#undef CONFIG_BT_NIMBLE_MAX_CONNECTIONS
#define CONFIG_BT_NIMBLE_MAX_CONNECTIONS 4
#undef CONFIG_BT_NIMBLE_ENABLE_PERIODIC_ADV
#undef CONFIG_BT_NIMBLE_PERIODIC_ADV_SYNC_TRANSFER
