#!/bin/sh
# One way to do the task. Run in the repository. It proves the task can be done and the check can tell.
set -eu
cat > src/duration.js <<'JS'
/** Format a number of seconds as "1h 2m 3s". Units that lead with zero are left out. */
export function formatDuration(seconds) {
  // Round once, before splitting into units, so 59.6 becomes a minute and not "60s".
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const parts = [];
  if (hours) parts.push(`${hours}h`);
  if (hours || minutes) parts.push(`${minutes}m`);
  parts.push(`${whole % 60}s`);
  return parts.join(' ');
}
JS
