#!/usr/bin/env bash
# Has Apple check a disk image, and attaches the ticket to it, so that a Mac also trusts it offline.
# electron-builder does this for the app inside, and not for the image that people download.
#
#   notarize.sh <image>      with APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID set
set -euo pipefail

image="$1"
account=(--apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID")

# This also succeeds when Apple says no, so the answer has to be read.
answer="$(xcrun notarytool submit "$image" "${account[@]}" --wait --output-format json)"
echo "$answer"
if [ "$(jq -r .status <<< "$answer")" != Accepted ]; then
  xcrun notarytool log "$(jq -r .id <<< "$answer")" "${account[@]}"
  exit 1
fi

# The service that hands out tickets drops connections now and then, for minutes at a time.
for wait in 15 30 45 60 60 0; do
  if xcrun stapler staple "$image"; then exit 0; fi
  sleep "$wait"
done
exit 1
