# Making a release

Builds happen on your own machines; GitHub only hosts the finished installers.
A release is a tag `vX.Y.Z` on GitHub with the installers attached.

## 1. Bump the version

The same number lives in three files: `package.json`, `src-tauri/Cargo.toml`
and `src-tauri/tauri.conf.json`. Then commit:

    git commit -am "release: 0.2.0"

## 2. macOS (on this Mac)

    scripts/release.sh

That runs `npm run tauri build`, finds the `.dmg` in
`src-tauri/target/release/bundle/dmg/`, tags the commit, and creates the GitHub
release with the disk image attached (or adds it to the release if one exists).
Release notes are generated from the commits since the last tag; edit them on
the release page afterwards if you like.

The app is not signed with an Apple developer certificate, so the first launch
on another Mac is blocked by Gatekeeper. The bundle is ad-hoc signed
(`signingIdentity: "-"` in `tauri.conf.json`), which matters: an unsigned
bundle makes macOS say the app "is damaged and can't be opened", with no way
past it, whereas an ad-hoc signed one gets the normal "Apple could not verify"
message with an **Open Anyway** button in **System Settings → Privacy &
Security**. Tell the person: open the app once, dismiss the message, go to
Privacy & Security, press Open Anyway, then open it again. After that it opens
normally.

If a Mac still says "damaged" (usually an older download), the fix is to clear
the quarantine flag in Terminal before opening the disk image:

    xattr -d com.apple.quarantine ~/Downloads/Family-Tree-*.dmg

Notarization through the Apple Developer Program ($99 a year) would remove the
whole step; see "Open items" in PLAN.md.

## 3. Windows (on a Windows PC)

Install once: Rust (rustup.rs), Node 24, Visual Studio Build Tools with the
"Desktop development with C++" workload. WebView2 is already on Windows 10/11.

    git clone https://github.com/franchyze923/family-tree-desktop
    cd family-tree-desktop
    npm install
    npm run tauri build

The installers land in `src-tauri\target\release\bundle\nsis\*-setup.exe` and
`...\msi\*.msi`. Upload the `.exe` to the same release:

    gh release upload v0.2.0 "src-tauri\target\release\bundle\nsis\Family Tree_0.2.0_x64-setup.exe"

Windows SmartScreen will warn about an unknown publisher on first run;
"More info → Run anyway" gets past it.

Without a Windows PC, a GitHub Actions job on a Windows runner can do this
build. On a private repo it uses about 20 to 30 of the 2,000 free minutes a
month, so a few releases a month stay free.

## 4. The in-app update check

On start-up the app asks GitHub for the latest release and compares its tag with the
version it was built with. For the **Download** button to point at the right file, keep
the tag as `vX.Y.Z`, keep the macOS file ending in `.dmg` and the Windows one in
`-setup.exe`, and leave the release marked neither draft nor pre-release. The script
already does all of that for the Mac side.

## 5. Tell your parents

Send them the release page link. Each release lists the `.dmg` for Mac and the
`-setup.exe` for Windows under **Assets**. Their `.ftree` files are not touched
by an upgrade; the app upgrades the file format itself on first open, after
taking a backup.
