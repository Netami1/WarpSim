# Changelog

All notable changes to WarpSim. Versions follow [Semantic Versioning](https://semver.org/); from 1.0.0 on,
this file is written by [release-please](https://github.com/googleapis/release-please) from the
[Conventional Commit](CONTRIBUTING.md#commit-and-pr-titles) titles of merged pull requests.

## [1.0.0](https://github.com/Netami1/WarpSim/compare/v0.2.0...v1.0.0) (2026-12-15)


### Features

* **ui:** show the version; WarpSim 1.0 ([#2](https://github.com/Netami1/WarpSim/issues/2)) ([1514fe8](https://github.com/Netami1/WarpSim/commit/1514fe827f838aed042464c59b4bbcbf4a90da0b))

## 0.2.0 (2026-12-11)

Resin mode, for bottom-up MSLA / DLP / SLA printers, beside the FDM simulator.

### Features

* **resin:** an FDM / Resin switch, with resin printer, film, resin and exposure settings
* **resin:** slices the model into layer images, or opens sliced `.goo`, `.sl1` and `.sl1s` files
* **resin:** finds islands, overhangs, suction cups, resin traps and sudden large layers
* **resin:** peel force through each piece and what holds it; cure depth, bonding and Z-bleed; curl from cure shrinkage
* **resin:** issues painted on the part and in a Layers view, with a layer slider and a see-through setting
* **resin:** Auto-fix adds supports (with ball contacts and tilted tips), drain holes and a raft; auto-orient tilts and raises the part
* **ui:** rotate rings replace the 90° and typed-angle buttons; Export saves the plate as it is now, each change switchable
* **fdm:** PC and nylon (PA6-CF) fitted to scanned test prints; every result view drawn on the part's own mesh
* **fdm:** Optimize 2.6× faster on large parts; Sensitivity and Optimize leave the part fan alone unless ticked

### Calibration

* resin peel, tip strength, cup suction, overhang reach and curl fitted on calibration plates from a HeyGears Reflex RS

## 0.1.0 (2026-12-03)

First public version: a browser-native FDM warping simulator. Load an STL / 3MF / OBJ / PLY, pick Bambu Lab
printer, filament and process profiles (or your own presets or a Bambu Studio project), and see where the
part lifts off the bed while printing and how it distorts after removal. Thermal history, viscoelastic
relaxation and voxel FEA with bed adhesion, all in Web Workers.
