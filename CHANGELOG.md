# Changelog

All notable changes to WarpSim. Versions follow [Semantic Versioning](https://semver.org/); from 1.0.0 on,
this file is written by [release-please](https://github.com/googleapis/release-please) from the
[Conventional Commit](CONTRIBUTING.md#commit-and-pr-titles) titles of merged pull requests.

## [1.8.3](https://github.com/Netami1/WarpSim/compare/v1.8.2...v1.8.3) (2026-12-30)


### Fixes

* **ui:** give every checkbox the same look ([#58](https://github.com/Netami1/WarpSim/issues/58)) ([7a15033](https://github.com/Netami1/WarpSim/commit/7a15033772250819a7749f2d0a08e944403b1f1d))
* **ui:** group and align the Sensitivity and Optimizer settings ([#55](https://github.com/Netami1/WarpSim/issues/55)) ([51f78ce](https://github.com/Netami1/WarpSim/commit/51f78cea0ea98cd6281dbcb213513cbce53a0ea8))
* **ui:** keep the Sensitivity and Optimizer settings in step with the sidebar ([#56](https://github.com/Netami1/WarpSim/issues/56)) ([af4ed01](https://github.com/Netami1/WarpSim/commit/af4ed012dbccdabd7c71b233490acb0e22514a50))

## [1.8.2](https://github.com/Netami1/WarpSim/compare/v1.8.1...v1.8.2) (2026-12-29)


### Performance

* **fdm:** try the fan limits early with fewer workers ([#53](https://github.com/Netami1/WarpSim/issues/53)) ([c7d498e](https://github.com/Netami1/WarpSim/commit/c7d498ebb73df7b61ea1b3244bca76c123a50509))

## [1.8.1](https://github.com/Netami1/WarpSim/compare/v1.8.0...v1.8.1) (2026-12-29)


### Performance

* **fdm:** try the fan limits early in Optimize ([#50](https://github.com/Netami1/WarpSim/issues/50)) ([f285811](https://github.com/Netami1/WarpSim/commit/f28581146712fe2429b7bd3d5441f9b79c8f49f6))


### Docs

* update Optimize timings and search notes ([#51](https://github.com/Netami1/WarpSim/issues/51)) ([2729d32](https://github.com/Netami1/WarpSim/commit/2729d32811c124464d0a1ed18f202a668eba1d96))

## [1.8.0](https://github.com/Netami1/WarpSim/compare/v1.7.0...v1.8.0) (2026-12-29)


### Features

* **fdm:** suggest wall, shell and infill changes that help the part ([#41](https://github.com/Netami1/WarpSim/issues/41)) ([648af52](https://github.com/Netami1/WarpSim/commit/648af527763c30d6cfcccfa0d307e97ece8b47c9))


### Performance

* **fdm:** run the strength checks during the Optimize search ([#45](https://github.com/Netami1/WarpSim/issues/45)) ([0b6505c](https://github.com/Netami1/WarpSim/commit/0b6505ca7a1beb4caac6ea1f244bbbb7e95513af))
* **fdm:** share Optimize runs with the same chamber conditions ([#43](https://github.com/Netami1/WarpSim/issues/43)) ([261bf8c](https://github.com/Netami1/WarpSim/commit/261bf8c7d7e7c90e5c52a4bb12b9080a225e0250))
* **sim:** assemble straight into the solver matrix with identical results ([#48](https://github.com/Netami1/WarpSim/issues/48)) ([c7acc94](https://github.com/Netami1/WarpSim/commit/c7acc94f0caaec671fb9fb661f7804e73d9728cc))
* **sim:** faster solver setup and matrix products with identical results ([#46](https://github.com/Netami1/WarpSim/issues/46)) ([4652c35](https://github.com/Netami1/WarpSim/commit/4652c35b294bbbd422fd756cddd46640d7195409))
* **sim:** faster thermal history with identical results ([#44](https://github.com/Netami1/WarpSim/issues/44)) ([ebd93c9](https://github.com/Netami1/WarpSim/commit/ebd93c9114164a95e2d5027ea331944a73a6d973))
* **sim:** vectorize the thermal history with identical results ([#47](https://github.com/Netami1/WarpSim/issues/47)) ([87963cf](https://github.com/Netami1/WarpSim/commit/87963cf25703b74a0f7e7ea066d08048de3dbb0b))


### Docs

* update Optimize timings ([#49](https://github.com/Netami1/WarpSim/issues/49)) ([5c6b923](https://github.com/Netami1/WarpSim/commit/5c6b9232222e36ac2aea43a107d1310d798b4160))

## [1.7.0](https://github.com/Netami1/WarpSim/compare/v1.6.2...v1.7.0) (2026-12-29)


### Features

* **fdm:** let Optimize try walls, shell layers and infill ([#39](https://github.com/Netami1/WarpSim/issues/39)) ([bd520c6](https://github.com/Netami1/WarpSim/commit/bd520c63dbd682fdd54ffa2a68e2dbd39e4c926a))

## [1.6.2](https://github.com/Netami1/WarpSim/compare/v1.6.1...v1.6.2) (2026-12-25)


### Fixes

* **ui:** keep the desktop workspace in view when scrolling ([#36](https://github.com/Netami1/WarpSim/issues/36)) ([94b5815](https://github.com/Netami1/WarpSim/commit/94b581517d23b84944febbb1f78773051f01af02))


### Performance

* **sim:** speed up staged mechanics and overlap removal for tall FDM models ([#37](https://github.com/Netami1/WarpSim/issues/37)) ([fbf2d6c](https://github.com/Netami1/WarpSim/commit/fbf2d6c85c78d6fc155685981e2c63b400324d7f))

## [1.6.1](https://github.com/Netami1/WarpSim/compare/v1.6.0...v1.6.1) (2026-12-24)


### Fixes

* **ui:** keep multipart results readable and warning dots round ([#34](https://github.com/Netami1/WarpSim/issues/34)) ([4b55684](https://github.com/Netami1/WarpSim/commit/4b5568406789966366cb8672b738d181a063e7fb))

## [1.6.0](https://github.com/Netami1/WarpSim/compare/v1.5.1...v1.6.0) (2026-12-23)


### Features

* **ui:** refresh WarpSim controls and viewport overlays with a green theme ([#32](https://github.com/Netami1/WarpSim/issues/32)) ([43af3af](https://github.com/Netami1/WarpSim/commit/43af3af02f0635ae4807bad524c342995426e334))


### Fixes

* **fdm:** reach full fan speed on the configured layer ([#30](https://github.com/Netami1/WarpSim/issues/30)) ([e4bb5f2](https://github.com/Netami1/WarpSim/commit/e4bb5f22772220226815ae98fb354d045b7a58ea))

## [1.5.1](https://github.com/Netami1/WarpSim/compare/v1.5.0...v1.5.1) (2026-12-23)


### Fixes

* preserve the .sl1s extension when exporting edited Prusa resin files ([#28](https://github.com/Netami1/WarpSim/issues/28)) ([10e71ea](https://github.com/Netami1/WarpSim/commit/10e71ea0800c5d1a544c0063ae252a5d1a69b4fe))


### Performance

* **fdm:** speed up Optimize with thermal caching and parallel removal sweeps ([#31](https://github.com/Netami1/WarpSim/issues/31)) ([bf84b42](https://github.com/Netami1/WarpSim/commit/bf84b4204eb5b2a44b5c5e8a48a0e2387f6cc1c0))

## [1.5.0](https://github.com/Netami1/WarpSim/compare/v1.4.0...v1.5.0) (2026-12-22)


### Features

* add offline built-in PrusaSlicer 2.9.8 presets ([842dd14](https://github.com/Netami1/WarpSim/commit/842dd14f4bebfcb75b44bc6d261c038fbbb0baaa))
* replace the open tray sample with a Gridfinity bin ([e3e14cf](https://github.com/Netami1/WarpSim/commit/e3e14cfcd8a01f0807547dc361808be2f85a1a45))

## [1.4.0](https://github.com/Netami1/WarpSim/compare/v1.3.2...v1.4.0) (2026-12-21)


### Features

* **fdm:** apply PrusaSlicer 3 tool print presets ([#23](https://github.com/Netami1/WarpSim/issues/23)) ([46b526d](https://github.com/Netami1/WarpSim/commit/46b526d9ac4e756d63112081f459d0701529012b))
* **fdm:** read PrusaSlicer 2 and 3 presets and projects ([#22](https://github.com/Netami1/WarpSim/issues/22)) ([70c1f32](https://github.com/Netami1/WarpSim/commit/70c1f32e791c9e9589e777ac7bda74b571b76b99))

## [1.3.2](https://github.com/Netami1/WarpSim/compare/v1.3.1...v1.3.2) (2026-12-21)


### Fixes

* **fdm:** keep separate parts from fusing on coarse simulation grids ([#20](https://github.com/Netami1/WarpSim/issues/20)) ([c71322d](https://github.com/Netami1/WarpSim/commit/c71322d559f661672644296d13d47d0f41898f45))

## [1.3.1](https://github.com/Netami1/WarpSim/compare/v1.3.0...v1.3.1) (2026-12-20)


### Fixes

* **fdm:** preserve narrow bed contacts and small parts on shared voxel grids ([#18](https://github.com/Netami1/WarpSim/issues/18)) ([4b9b6fe](https://github.com/Netami1/WarpSim/commit/4b9b6fe2efb824284d21bd22aa980a3b4f40478e))

## [1.3.0](https://github.com/Netami1/WarpSim/compare/v1.2.0...v1.3.0) (2026-12-20)


### Features

* **fdm:** accelerate mechanical solves with WebGPU and automatic CPU fallback ([#16](https://github.com/Netami1/WarpSim/issues/16)) ([ae87fe5](https://github.com/Netami1/WarpSim/commit/ae87fe5c9ee6c0832bf3d298da6aa7b58ab3aff7))

## [1.2.0](https://github.com/Netami1/WarpSim/compare/v1.1.0...v1.2.0) (2026-12-20)


### Features

* **fdm:** simplify the sidebar, edit object settings and refine knock-over estimates ([#13](https://github.com/Netami1/WarpSim/issues/13)) ([f2c34bf](https://github.com/Netami1/WarpSim/commit/f2c34bf188c6fadc40f1659207bae2a23c4c640d))


### Performance

* **fdm:** speed up Optimize by reusing removal results when only brim or glue changes ([#15](https://github.com/Netami1/WarpSim/issues/15)) ([5984b04](https://github.com/Netami1/WarpSim/commit/5984b04130ea2c74a25a76981e2dd8f58a340df4))

## [1.1.0](https://github.com/Netami1/WarpSim/compare/v1.0.3...v1.1.0) (2026-12-19)


### Features

* **fdm:** detect nozzle knock-over risk and respect 3MF object settings ([#11](https://github.com/Netami1/WarpSim/issues/11)) ([e0b5b37](https://github.com/Netami1/WarpSim/commit/e0b5b37634225aaf8b54fa66c5516a3c9ac62ff3))

## [1.0.3](https://github.com/Netami1/WarpSim/compare/v1.0.2...v1.0.3) (2026-12-19)


### Fixes

* **fdm:** stabilize sparse infill cooling and keep bed bond colors visible ([#9](https://github.com/Netami1/WarpSim/issues/9)) ([c23e1e3](https://github.com/Netami1/WarpSim/commit/c23e1e3d7cd213d8bd346f9bed85b9e988444fb5))

## [1.0.2](https://github.com/Netami1/WarpSim/compare/v1.0.1...v1.0.2) (2026-12-18)


### Fixes

* **fdm:** refresh changed meshes and correct layer timing and creep ([#6](https://github.com/Netami1/WarpSim/issues/6)) ([d39d2bc](https://github.com/Netami1/WarpSim/commit/d39d2bceaef98c89e2ef471654283e09e4bc67f6))

## [1.0.1](https://github.com/Netami1/WarpSim/compare/v1.0.0...v1.0.1) (2026-12-17)


### Fixes

* **fdm:** skip nozzle heating on empty layer passes ([#4](https://github.com/Netami1/WarpSim/issues/4)) ([cb5b6e0](https://github.com/Netami1/WarpSim/commit/cb5b6e00253837cdd692004d9998f700f4cc9192))

## [1.0.0](https://github.com/Netami1/WarpSim/compare/v0.2.0...v1.0.0) (2026-12-15)

### Highlights

WarpSim leaves beta. What changed since 0.2.0:

* **Out of beta.** The version shows at the top of the page, linked to its release notes, and print reports carry it.
* **Resin: hollowing and drain holes.** Hollow a part with walls as thick as you choose and drill drain holes by hand. A sealed hollow shows as a resin trap.
* **Resin Auto-fix: plate supports on a raft.** Supports stand on the plate where they can, on a raft shaped like Blueprint Studio's, with tilted tips that reach it.
* **Face the plate.** Mark faces that should face the plate and may take supports.
* **Per-part scale**, 10%–1000%, in FDM and resin.
* **FDM: closer to real curl.** Finished parts stop curling while the rest prints (fan reach); distortion after removal counts only the curl of peeled ends; thick plates were measured in PETG and PLA.
* **One next-step button:** Optimize in FDM, Auto-fix in resin.
* **A 3DBenchy on supports** resin sample.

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
