# Mobile tests

One command drives a real iPhone and an Android phone or emulator. Devices and apps are in `config/mobile.yaml`; settings for one computer go in `config/mobile.local.yaml`.

```bash
npm run mobile -- doctor                    # what's connected and how to fix what isn't
npm run mobile -- up android                # or: up ios
npm run mobile -- open android settings     # start an app
npm run mobile -- android tree              # list what's on screen
npm run mobile -- android tap "Display"
npm run mobile -- android swipe up
npm run mobile -- shot android home         # saved in data/mobile/screens
```

Use `ios` in place of `android` for the iPhone. Run `npm run mobile -- ios` or `android` with nothing after it to list every command.

## First-time setup
**Android:** install Android Studio, create an emulator, and put its name in `android.avd`.

**iPhone (needs a Mac):**
1. Install Xcode, plug in the iPhone, tap Trust, and turn on Developer Mode.
2. In `config/mobile.yaml`, set `ios.udid`, `ios.wda.team` and `ios.wda.bundleId`.
3. Run `npm run mobile -- up ios`. The first build takes a few minutes.
4. On the phone, trust the developer under Settings > General > VPN & Device Management.

Sample tests: `tools/mobile/samples/`. Never type passwords with these tools.
