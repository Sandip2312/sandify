#!/usr/bin/env bash
set -euo pipefail

KEYSTORE_FILE="sandify-release.keystore"
KEY_ALIAS="sandify_release"

echo "=== Sandify Production Android Keystore Generator ==="
echo "IMPORTANT: Keep $KEYSTORE_FILE and its passwords in a safe offline backup (never commit to Git!)."
echo ""

keytool -genkeypair -v \
  -storetype PKCS12 \
  -keystore "$KEYSTORE_FILE" \
  -alias "$KEY_ALIAS" \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000

echo ""
echo "=== Base64 String for GitHub Secret ANDROID_KEYSTORE_BASE64 ==="
base64 -w 0 "$KEYSTORE_FILE" 2>/dev/null || base64 "$KEYSTORE_FILE" | tr -d '\n'
echo ""
echo ""
echo "Add these 4 GitHub Repository Secrets (Settings -> Secrets and variables -> Actions):"
echo "  1. ANDROID_KEYSTORE_BASE64   = (the base64 string printed above)"
echo "  2. ANDROID_KEYSTORE_PASSWORD = (the keystore password you entered)"
echo "  3. ANDROID_KEY_ALIAS         = $KEY_ALIAS"
echo "  4. ANDROID_KEY_PASSWORD      = (the key password you entered)"
