#!/usr/bin/env bash
# Verify an official Karachan release APK: signature, signing certificate and versionName vs. tag.
#
# Usage: scripts/verify-release.sh <apk> <tag>
#   e.g. scripts/verify-release.sh karachan-feed-2.36.apk v2.36
#
# Tools: apksigner and aapt2 from Android SDK build-tools (found via APKSIGNER/AAPT2,
# PATH, ANDROID_HOME/ANDROID_SDK_ROOT or sdk.dir in local.properties).
set -euo pipefail

EXPECTED_CERT_SHA256="d820955a1844683932131207f7dc13e6d1fd2764a9dfe55bee9d81d42546b676"
EXPECTED_PACKAGE="org.karafeed"

usage() {
  echo "Usage: $0 <apk> <tag>   (e.g. $0 karachan-feed-2.36.apk v2.36)" >&2
  exit 2
}

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# Print the path of an SDK build-tool, preferring the newest build-tools version.
find_tool() {
  local name="$1" override="$2" candidate sdk
  if [[ -n "$override" ]]; then
    [[ -x "$override" ]] || fail "$name override is not executable: $override"
    echo "$override"
    return
  fi
  if candidate="$(command -v "$name" 2>/dev/null)"; then
    echo "$candidate"
    return
  fi
  local roots=()
  [[ -n "${ANDROID_HOME:-}" ]] && roots+=("$ANDROID_HOME")
  [[ -n "${ANDROID_SDK_ROOT:-}" ]] && roots+=("$ANDROID_SDK_ROOT")
  local repo_root
  repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  if [[ -f "$repo_root/local.properties" ]]; then
    sdk="$(sed -n 's/^sdk\.dir=//p' "$repo_root/local.properties" | tail -n 1)"
    [[ -n "$sdk" ]] && roots+=("$sdk")
  fi
  for sdk in "${roots[@]}"; do
    candidate="$(find "$sdk/build-tools" -mindepth 2 -maxdepth 2 -name "$name" -type f 2>/dev/null | sort -V | tail -n 1)"
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      echo "$candidate"
      return
    fi
  done
  fail "$name not found (set $name, ANDROID_HOME or sdk.dir in local.properties)"
}

[[ $# -eq 2 ]] || usage
apk="$1"
tag="$2"
[[ -f "$apk" ]] || fail "APK not found: $apk"

expected_version="${tag#v}"
[[ "$expected_version" =~ ^[0-9]+(\.[0-9]+)*$ ]] || fail "unexpected tag format: $tag (expected e.g. v2.36)"

apksigner="$(find_tool apksigner "${APKSIGNER:-}")"
aapt2="$(find_tool aapt2 "${AAPT2:-}")"

echo "== $apk (tag $tag)"

# 1. Signature validity.
if ! verify_out="$("$apksigner" verify --verbose --print-certs "$apk" 2>&1)"; then
  echo "$verify_out" >&2
  fail "apksigner verify failed"
fi
echo "OK: APK signature verifies"

# 2. Signing certificate.
mapfile -t certs < <(printf '%s\n' "$verify_out" \
  | sed -n 's/^Signer #[0-9][0-9]* certificate SHA-256 digest: //p' \
  | tr 'A-F:' 'a-f' | tr -d ':')
if [[ ${#certs[@]} -eq 0 ]]; then
  echo "$verify_out" >&2
  fail "no signer certificate SHA-256 found in apksigner output"
fi
if [[ ${#certs[@]} -ne 1 ]]; then
  fail "expected exactly 1 signer, found ${#certs[@]}"
fi
cert="${certs[0]}"
if [[ "$cert" != "$EXPECTED_CERT_SHA256" ]]; then
  fail "signing certificate mismatch: got $cert, expected $EXPECTED_CERT_SHA256"
fi
echo "OK: signing certificate SHA-256 $cert"

# 3. Package name and versionName vs. tag.
badging="$("$aapt2" dump badging "$apk" 2>/dev/null | head -n 1)" || true
package="$(printf '%s\n' "$badging" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
version_name="$(printf '%s\n' "$badging" | sed -n "s/.*versionName='\([^']*\)'.*/\1/p")"
[[ -n "$version_name" ]] || fail "could not read versionName from $apk"
if [[ "$package" != "$EXPECTED_PACKAGE" ]]; then
  fail "unexpected package name: $package (expected $EXPECTED_PACKAGE)"
fi
if [[ "$version_name" != "$expected_version" ]]; then
  fail "versionName $version_name does not match tag $tag (expected $expected_version)"
fi
echo "OK: package $package, versionName $version_name matches tag $tag"

echo "PASS: $apk is an official Karachan release for $tag"
