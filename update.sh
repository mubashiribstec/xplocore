#!/bin/sh
# Get the newest version and put it into use. A backup is made first.
exec bash "$(dirname "$0")/install.sh" --update "$@"
