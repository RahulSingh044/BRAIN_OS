# BrainOS desktop

## Development

From `desktop/`, install dependencies with `npm ci`, then run `npm start` to launch Next.js and Electron together.

## Build installers

Run these commands from `desktop/` on the target operating system:

| Platform | Command | Output |
| --- | --- | --- |
| Windows | `npm run dist:win` | Interactive NSIS installer |
| Windows portable | `npm run dist:portable` | Portable executable |
| macOS | `npm run dist:mac` | Disk image and ZIP for the current architecture |
| Linux | `npm run dist:linux` | AppImage |

For a specific Mac architecture, use `npm run dist:mac:arm64` or `npm run dist:mac:x64`. A universal build is available with `npm run dist:mac:universal`; it requires compatible native dependencies for both architectures. Packages are written to `dist/`.

## Install and first launch

- **Windows:** Open the installer, choose whether to create a desktop shortcut, and select **Install**.
- **macOS:** Open the DMG and drag BrainOS into **Applications**. Eject the disk image, then open BrainOS from Applications.
- **Linux:** Save the AppImage in a permanent location, allow it to run as an executable in file properties, and open it.

On macOS, the first launch shows a setup wizard with tracking, permission and browser extension checkpoints. Linux retains its existing setup flow. See the [user installation and removal guide](../docs/getting-started.md) for setup choices and uninstall instructions.

## Customize the macOS installer

The disk image uses `public/installer/dmg-background.png`. Edit the matching SVG and run `node scripts/render-dmg-background.js` from `desktop/` to regenerate the PNG. The icon positions in `package.json` align with the arrow in the artwork.

The first launch wizard lives in `electron/setup/`. It runs before the existing setup integrations on macOS and Linux. Canceling leaves setup incomplete so it can be shown on the next launch.
