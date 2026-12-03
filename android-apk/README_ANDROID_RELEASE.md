# Sandify Android APK — Signed Production Release Guide

## 1. One-Time Keystore Generation (Run on Your PC — NEVER Commit Keystore to Git!)
On Windows (Command Prompt with Java JDK 17 installed):
```cmd
keytool -genkeypair -v -storetype PKCS12 -keystore sandify-release.keystore -alias sandify_release -keyalg RSA -keysize 2048 -validity 10000
certutil -encode sandify-release.keystore keystore_b64.txt
```
Open `keystore_b64.txt`, remove the `-----BEGIN CERTIFICATE-----` and `-----END CERTIFICATE-----` lines and line breaks, and copy the single Base64 string.

## 2. Add 4 GitHub Actions Secrets
Go to **GitHub Repo -> Settings -> Secrets and variables -> Actions -> New repository secret**:
- `ANDROID_KEYSTORE_BASE64` — Base64 contents of `sandify-release.keystore`
- `ANDROID_KEYSTORE_PASSWORD` — Keystore password
- `ANDROID_KEY_ALIAS` — `sandify_release`
- `ANDROID_KEY_PASSWORD` — Key password

## 3. Run Signed Build on GitHub Actions
Go to **Actions -> Build Sandify Android APK -> Run workflow**:
- `build_type`: `release`
- `version_name`: `5.4.0`
- `version_code`: `540`

GitHub Actions compiles `assembleRelease`, verifies the signature with `apksigner verify`, computes the real `Sandify.apk.sha256` checksum, and publishes both to GitHub Releases. Copy the printed SHA-256 hash into **Admin Portal -> APK & App Settings** so users can verify downloads honestly.
