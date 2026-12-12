# Tracker

A modern, browser-based take on [Open Source Physics Tracker](https://opensourcephysics.github.io/tracker-website/): open a video, calibrate a known length, mark an object frame by frame, and get its position, velocity and acceleration as plots and tables.

It is a clean-room rewrite (no Tracker code) that runs entirely in the browser. Videos never leave the device, and it installs as an offline-capable app (PWA).

## Features

- **Frame-accurate video**: MP4/MOV are decoded with WebCodecs (H.264, HEVC, VP9 and AV1 where the browser supports them). B-frames, variable frame rate and phone rotation metadata are handled. Other formats such as WebM fall back to the `<video>` element.
- **Calibration**: a draggable calibration stick with an editable real-world length, plus a coordinate system you can move and rotate.
- **Point-mass tracking**: multiple tracks. In Mark mode each click places a point and advances by the clip's step size. Points can be dragged, selected and deleted.
- **Autotracking**: mark an object once and press Autotrack (A). Template matching with motion prediction follows it to the end of the clip at sub-pixel precision (⇧A or the « button tracks backward to the start instead), stops where the match gets weak so you can re-mark and continue, and the whole run is a single undo step.
- **Kinematics**: x, y, vₓ, vᵧ, |v|, aₓ, aᵧ, |a|, from central differences that stay exact with non-uniform timestamps.
- **Momentum and energy**: pₓ, pᵧ, |p|, kinetic energy K, potential energy U = m·g·y and total energy E, from each track's mass and an adjustable g (converted for cm, mm, ft and other common units).
- **Analysis**: two plots with any variable against any other (click a point to jump to its frame), a data table and CSV export.
- **Vectors**: velocity and acceleration arrows drawn on the video at the current frame, or at every marked frame as a motion diagram. Lengths scale automatically and can be adjusted.
- **Data functions**: define your own columns, like `F = m*ay` or `θ = atan2(vy, vx)`, from any variable, mass, g and other functions. They appear in plots, the table, fits and CSV export, and errors are shown as you type.
- **Curve fitting**: linear, quadratic, cubic, exponential and sinusoid fits on any plot, with each parameter's value and unit, R² and the number of points. Drag across a plot to fit part of the data.
- **Clip settings**: start and end frame, step size, and a frame-rate override for slow-motion footage.
- **Projects**: a library of projects kept in the browser, each autosaved with its video (up to 1 GB) and a thumbnail. Create, open, rename, duplicate, search and delete them from the File menu or the Projects dialog, and recent projects appear on the start screen. Opening a different video starts a new project without losing the old one. Projects import and export as `.tracker.json` files, with undo/redo.
- **Tracker import**: open OSP Tracker `.trk` projects and `.trz` packages. Point-mass tracks, the calibration, the coordinate system and the clip come across, and a `.trz` brings its video along.
- Light and dark themes and a responsive layout down to phone width.

### Keyboard

| Key | Action |
| --- | --- |
| ← / → (⇧ for ×10) | Step through the clip |
| Space | Play / pause |
| Home / End | Clip start / end |
| V / M / Esc | Select tool / Mark tool / back to Select (or stop autotracking) |
| A / ⇧A | Autotrack forward / backward from the current frame |
| Delete | Delete the selected point |
| ⌘Z / ⇧⌘Z | Undo / redo |
| ⌘O / ⇧⌘O | Open video / projects |
| ⌘S | Export project file |
| Wheel, double-click | Zoom / fit. Drag the background to pan. |

## Development

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit tests (Vitest)
npm run test:e2e     # build + Playwright E2E in Google Chrome
npm run lint
```

E2E tests use the installed **Google Chrome** (`channel: 'chrome'`), because open-source Chromium builds can't decode H.264. The fixture video is a synthetic projectile with a known g = 9.8 m/s². `npm run fixtures` regenerates it, and requires `ffmpeg`.

### Layout

```
src/core/    pure TS: coordinate transforms, kinematics, project model (unit-tested)
src/video/   mp4box + WebCodecs frame source, <video> fallback, frame cache
src/state/   Zustand store with undo history; IndexedDB persistence
src/ui/      Viewer (canvas + SVG overlay), Timeline, Plot, DataTable, panels
e2e/         Playwright tests and fixtures
```

## Deploying

It's a static site. On Vercel, import the repository (the build is detected automatically) or run `npx vercel --prod`. Serve it over HTTPS, which WebCodecs and the service worker require.

## Roadmap

ML point tracking in the browser (e.g. CoTracker via WebGPU), saving fits with the project, image-sequence videos, importing Tracker's models and other track types, dynamic and analytic models, vectors and center of mass, line profiles.

## License

MIT
