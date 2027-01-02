#!/usr/bin/env bash
# Self-test for scripts/verify-release.sh using stubbed apksigner/aapt2 output.
# Optionally also checks a real APK: KARACHAN_APK=<official 2.35 apk> scripts/test-verify-release.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/verify-release.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

good="d820955a1844683932131207f7dc13e6d1fd2764a9dfe55bee9d81d42546b676"
colon_upper="$(printf '%s' "$good" | tr 'a-f' 'A-F' | sed 's/../&:/g; s/:$//')"
touch "$tmp/app.apk"

make_stubs() { # <cert as printed by apksigner> <versionName>
  cat > "$tmp/apksigner" <<STUB
#!/usr/bin/env bash
echo "Verifies"
echo "Signer #1 certificate SHA-256 digest: $1"
STUB
  cat > "$tmp/aapt2" <<STUB
#!/usr/bin/env bash
echo "package: name='org.karafeed' versionCode='46' versionName='$2'"
STUB
  chmod +x "$tmp/apksigner" "$tmp/aapt2"
}

failures=0
expect() { # <PASS|FAIL> <label> <tag>
  local want="$1" label="$2" tag="$3" got
  if APKSIGNER="$tmp/apksigner" AAPT2="$tmp/aapt2" "$script" "$tmp/app.apk" "$tag" >/dev/null 2>&1; then got=PASS; else got=FAIL; fi
  if [[ "$got" == "$want" ]]; then echo "ok   $label ($got)"; else echo "FAIL $label (want $want, got $got)"; failures=$((failures + 1)); fi
}

make_stubs "$good" "2.35";        expect PASS "lowercase hex cert, matching tag" v2.35
make_stubs "$colon_upper" "2.35"; expect PASS "uppercase colon-separated cert (R-06)" v2.35
make_stubs "$good" "2.35";        expect FAIL "versionName != tag" v2.36
make_stubs "fe764bc0$(printf '%s' "$good" | cut -c9-)" "2.35"; expect FAIL "wrong certificate" v2.35

if [[ -n "${KARACHAN_APK:-}" ]]; then
  if "$script" "$KARACHAN_APK" v2.35 >/dev/null 2>&1; then echo "ok   real APK $KARACHAN_APK with v2.35 (PASS)"
  else echo "FAIL real APK $KARACHAN_APK with v2.35"; failures=$((failures + 1)); fi
fi

if [[ $failures -ne 0 ]]; then
  echo "$failures test(s) failed"
  exit 1
fi
echo "All verify-release tests passed"
