#!/bin/sh
# Get the newest version and put it into use. A backup is made first.
exec "$(dirname "$0")/install.sh" --update "$@"
