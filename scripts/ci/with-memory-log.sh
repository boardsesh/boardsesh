#!/usr/bin/env bash
# Run a command and print the machine's memory every 10 s while it runs:
#   bash scripts/ci/with-memory-log.sh vp run typecheck
# When a runner dies mid-step, the last [memory] line tells whether it ran out
# (#9436). The lines go out live because a dead runner reaches no later step.
# The log never changes the result: the script exits with the command's status.
set -uo pipefail

log_memory() {
  local lowest=
  while :; do
    local total available swap_total swap_free biggest
    read -r total available swap_total swap_free < <(awk '
      /^MemTotal:/ { total = $2 } /^MemAvailable:/ { available = $2 }
      /^SwapTotal:/ { swap_total = $2 } /^SwapFree:/ { swap_free = $2 }
      END { printf "%d %d %d %d\n", total / 1024, available / 1024, swap_total / 1024, swap_free / 1024 }
    ' /proc/meminfo)
    if [[ -z "$lowest" || "$available" -lt "$lowest" ]]; then lowest=$available; fi
    # Biggest processes by resident memory, so the log names what is using it.
    biggest=$(ps -eo rss=,comm= --sort=-rss | awk 'NR <= 4 { printf "%s%s %d", (NR > 1 ? ", " : ""), $2, $1 / 1024 }')
    printf '[memory] %s used %d of %d MB, available %d (lowest %d), swap used %d of %d | %s\n' \
      "$(date -u +%H:%M:%S)" $((total - available)) "$total" "$available" "$lowest" \
      $((swap_total - swap_free)) "$swap_total" "$biggest"
    # Detached from the step's output, so a leftover sleep cannot hold it open.
    sleep 10 >/dev/null 2>&1
  done
}

logger_pid=
if [[ -r /proc/meminfo ]]; then
  log_memory 2>/dev/null &
  logger_pid=$!
fi

"$@"
status=$?

if [[ -n "$logger_pid" ]]; then kill "$logger_pid" 2>/dev/null || true; fi
exit "$status"
