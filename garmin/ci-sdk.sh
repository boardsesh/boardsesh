#!/usr/bin/env bash
# GitHub-hosted Linux runner only. Keep the session and SDK out of caches.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GITHUB_PATH:?}"
: "${GARMIN_USERNAME:?Missing dedicated SDK login}" "${GARMIN_PASSWORD:?Missing SDK password}"
: "${CIQ_AGREEMENT_HASH:?Set the reviewed SDK agreement hash in the garmin-store environment}"

umask 077
work=$(mktemp -d "$RUNNER_TEMP/ciq.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
# The CLI stores token.json separately from --config, under HOME.
destination="$HOME/.Garmin/ConnectIQ"
export HOME="$work"
manager="$work/connect-iq-sdk-manager"
config="$work/ciq.yaml"
touch "$config"
curl --fail --silent --show-error --location --retry 2 --max-time 90 \
  'https://github.com/lindell/connect-iq-sdk-manager-cli/releases/download/v0.8.4/connect-iq-sdk-manager-cli_0.8.4_Linux_x86_64.tar.gz' \
  -o "$work/manager.tar.gz"
echo "5d57b8f9cfcd02d3b3f48e19d6daca0480e4c6f627926f15d8617ef8a6f57e0b  $work/manager.tar.gz" | sha256sum --check -
tar -xzf "$work/manager.tar.gz" -C "$work" connect-iq-sdk-manager

# Only accept the specific agreement previously reviewed by the account owner.
"$manager" --config "$config" agreement accept --agreement-hash "$CIQ_AGREEMENT_HASH"
if ! timeout 150 "$manager" --config "$config" login </dev/null >"$work/login.log" 2>&1; then
  echo 'Garmin SDK login failed. Check the dedicated account and its login requirements.' >&2
  exit 1
fi
unset GARMIN_USERNAME GARMIN_PASSWORD
"$manager" --config "$config" sdk download 9.2.0
"$manager" --config "$config" device download --manifest garmin/manifest.xml --include-fonts
mkdir -p "$destination"
for component in Sdks Devices Fonts; do
  [[ ! -e "$destination/$component" ]] || { echo "Expected a fresh runner" >&2; exit 1; }
  mv "$work/.Garmin/ConnectIQ/$component" "$destination/"
done
sdk_bin=("$destination"/Sdks/connectiq-sdk-lin-9.2.0-*/bin)
[[ ${#sdk_bin[@]} == 1 && -x "${sdk_bin[0]}/monkeyc" && -x "${sdk_bin[0]}/simulator" ]] || {
  echo 'Expected one Connect IQ 9.2.0 Linux SDK' >&2
  exit 1
}
echo "${sdk_bin[0]}" >> "$GITHUB_PATH"
