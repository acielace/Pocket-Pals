# Running Pocket Pals on your own computer

This is the classic Expo workflow: the code lives on YOUR machine, and your
phone loads the app from it over Wi-Fi.

## One-time setup

1. **Install Node.js** (the JavaScript engine that runs the tools)
   - Go to https://nodejs.org and download the "LTS" version.
   - Install it with the default options.
   - Check it worked: open a terminal (Windows: PowerShell, Mac: Terminal)
     and type `node --version` — you should see a version number.

2. **Get the code**
   - Unzip `pocket-pals-app-source.zip` anywhere you like, e.g. your Desktop.
   - (Optional but recommended) Install **VS Code** from https://code.visualstudio.com
     and open the unzipped folder in it — this is where you can read the code.

3. **Install the project's dependencies** (the building blocks it needs)
   - In the terminal, go into the folder: `cd pocket-pals-app`
   - Type: `npm install` (downloads libraries, takes a few minutes)
   - Note: the project ships with a small `.npmrc` file that tells npm to
     ignore some outdated version complaints from the TensorFlow packages —
     keep it in the folder and `npm install` just works.

## Every time you want to run the app

4. **Start the dev server**
   - In the terminal, in the project folder, type: `npx expo start`
   - A QR code appears in the terminal.

5. **Open it on your phone**
   - Install **Expo Go** from the Play Store.
   - Your phone and computer must be on the **same Wi-Fi network**.
   - Open Expo Go and scan the QR code. The app loads on your phone.
   - Press `s` in the terminal to switch modes if the QR method fails, then
     try `npx expo start --tunnel` (works even on different networks).

## Project map (where the codes are)

```
pocket-pals-app/
  app.json                  <- app settings (name, icon, splash)
  metro.config.js           <- Metro settings (adds .bin to asset types)
  .npmrc                    <- npm settings (keep it next to package.json)
  assets/
    images/                 <- app icon, splash paw, adaptive icon
    models/ssd-mobilenetv2/ <- the bundled offline pet-spotter model
                               (model.json + 5 weight shards)
    test-photos/            <- the four built-in test pals' photos
  src/
    theme.ts                <- our color palette (change the look here)
    app/
      _layout.tsx           <- root: which screens exist + model pre-warm
      index.tsx             <- Collection screen (collected pets only,
                               no camera)
      add.tsx               <- Add screen (capture: shutter, sound toggle,
                               confirm sheet)
      stats.tsx             <- Stats screen (the three counters)
    components/
      PetSpotterLive.tsx    <- the live camera: spotter box, percentage,
                               tap-to-focus, pinch-to-zoom (used only by
                               the capture screen)
      BottomNav.tsx         <- bottom tab bar with big + and sliding underline
      Icons.tsx             <- paw, camera, cat, dog... vector icons
    lib/
      database.ts           <- SQLite memory bank
      petDetector.ts        <- the TensorFlow pet spotter (offline model)
      photoStore.ts         <- moves photos into permanent storage
      seedPhotos.ts         <- the four built-in test pals
```

## Tips

- The terminal must stay open while testing — it IS the server.
- Shake the phone (or press `r` in the terminal) to reload after code changes.
- **Pet spotter**: the detection model now ships INSIDE the app
  (`assets/models/ssd-mobilenetv2/`) and is loaded at app startup, before
  any camera is involved — so Pet Spotter works in airplane mode from the
  very first launch (nothing is downloaded) and the capture screen opens
  with the model already prepared. If the camera screen still says
  "waking up…" for a moment, that is just the model warming up; the
  shutter always works meanwhile.
- **Camera**: lives only in the capture screen (orange + button). The
  Collection tab never touches the camera. Tap the preview to focus, and
  pinch with two fingers to zoom (a small "Zoom %" readout flashes while
  you pinch). Leaving the capture screen releases the camera completely.
- **Shutter sound**: the speaker button in the capture screen's top bar
  toggles it. The spotter's hidden preview frames are always silent
  either way.
- This project pairs with a build in progress: new steps arrive as updated
  files, and you re-run `npx expo start` to see them.
