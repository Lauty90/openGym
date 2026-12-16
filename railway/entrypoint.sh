#!/bin/sh
# The image starts as root so a Railway volume at /data (mounted root-owned) can be
# given to the unprivileged user. Then the server runs as that user. A second start
# that is already unprivileged just runs the command.
set -eu
if [ "$(id -u)" = 0 ]; then
  data="${DATA_DIR:-/data}"
  mkdir -p "$data"
  # -h: do not follow a symlink out of the volume. BusyBox chown supports it.
  if ! chown -R -h opengym:opengym "$data"; then
    echo "could not give $data to opengym" >&2
    exit 1
  fi
  exec su-exec opengym:opengym "$@"
fi
exec "$@"
