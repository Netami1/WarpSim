# WarpSim

A browser-native simulator for FDM warping and resin printability. It has two modes, switched at the
top of the page:

- **FDM**: load an STL / 3MF / OBJ / PLY, pick a Bambu Lab printer, filament and process profile (or
  import your own presets or a Bambu Studio / PrusaSlicer project 3MF), and see where the part will lift off the bed
  while printing and how it will distort after removal. Then use **Sensitivity** to see which settings
  matter for *this* part, and **Optimize** to search for settings that minimise warping.
- **Resin**, for bottom-up MSLA / DLP / SLA printers: load a supported model or a sliced file
  (`.goo`, `.sl1`), and see what will fail: islands, overhangs, suction cups, resin traps, supports
  and necks the peel tears, gaps that fill in, curl. **Auto-fix** adds supports, drain holes and a raft
  for what it finds. See *Resin mode* below.

**Try it: <https://netami1.github.io/WarpSim/>**

Everything runs client-side (Web Workers do the simulation): models and presets never leave your
computer, and it can be hosted as a static site.

**FDM acceleration.** Under **Material model & calibration ? Compute**, Auto tries hardware WebGPU
for mechanical solves on meshes with at least 6,000 voxels, including Optimize and Sensitivity.
Smaller jobs and browsers without WebGPU use the CPU. If GPU setup fails, a device is lost or a solve
misses its tolerance, the worker restarts that job on CPU. The simulation summary shows which backend
completed the main solve. Choose **CPU only** to reproduce the reference solver. GPU rounding and
sweep order can change results slightly, especially near a lift or knock-over threshold.
Speed depends on the model and hardware. WebGPU needs HTTPS or localhost.

> **Calibration coverage.** FDM mode is fitted to test prints from one printer (a Bambu Lab H2D) on a Textured PEI
> plate, resin mode to three calibration plates on one resin printer (a HeyGears Reflex RS). See
> *FDM calibration status* and *Resin calibration status* below for how well each does and where it
> is still a guess. When it is unsure whether a part stays down, FDM mode leans to "lifts". Tried it
> on a print? Please [report how it came out](https://github.com/Netami1/WarpSim/issues/new/choose):
> results from other printers, plates, films and resins are what the model needs most.

```
npm install
npm run dev        # http://localhost:5173
npm test           # physics trend and resin tests (Node ≥ 18)
npm run build      # static site in dist/
npm run profiles   # regenerate the built-in presets (src/data/bambu-presets.json) from a local Bambu Studio install
npm run profiles:prusa # regenerate the bundled PrusaSlicer 2.9.8 presets from the pinned source
```

The **Built-in PrusaSlicer 2 presets (2.9.8)** source includes Prusa Research FFF printers with
0.4 mm nozzles, compatible filament profiles and print presets. It works offline without a slicer
installation. PrusaSlicer 3 preview and other vendor bundles can be loaded from local folders.
The original Prusa Research INI, AGPL v3 license and commit-pinned SHA-256 provenance are in
`public/presets/prusa-2.9.8/`. The generator verifies the source checksums and inheritance before
converting the simulator-relevant settings. This is the release's bundled profile snapshot rather
than subsequent profile updates; the updater index and graphical assets are unnecessary for simulation.

## Hosting

`npm run build` writes a static site to `dist/` with relative paths, so it works from any folder of any
static host. The hosted copy follows releases: `.github/workflows/release.yml` tests, builds and
publishes it to GitHub Pages when a release is made (turn on *Settings > Pages > Source: GitHub Actions*
once). The version shows at the top left of the page; [CHANGELOG.md](CHANGELOG.md) lists what each
release changed, and [CONTRIBUTING.md](CONTRIBUTING.md) how changes and releases are made. The hosted copy does everything
the local one does except find your slicer presets by itself: there you pick the slicer's folder once
(see below).

## Plates and parts

Like Bambu Studio, WarpSim shows every plate of a project 3MF: plates in a grid of ceil(√n) columns,
one plate size plus 20% apart (`src/io/plates.ts`). Parts keep the plate and position the project gave
them. Drag a part to move it anywhere, onto another plate or off the plates. Click a plate, or use
the *Plate* menu, to select it. Only the selected plate is simulated, with all its parts together, as
one print. Parts that stick out past a plate edge show in amber. A part belongs to the plate under
its centre. *Add plate* adds an empty plate. Moving parts or switching plates clears the results.

For Bambu Studio 3MF projects, object settings override the project defaults for brim type and
width, sparse infill, wall loops and top and bottom shell layers. Select an object to see its
effective settings in *Part & process*. These overrides follow the object between plates.
Inner brims follow enclosed openings in the first layer. Outer brims follow its exterior.
Optimize tries a common width across the selected plate and preserves inner and combined brim types.

Drag the edge of the settings panel or of the results panel to resize it (double-click the edge to put it
back); the sizes are remembered. In a narrow window the page becomes one column: the view, the results,
then the settings.
**Reset** (top right) starts over as if WarpSim had just been opened: no model, no results, and every
setting, preset choice and imported preset source back to its default.
While a simulation runs, the parts are hidden and the viewport shows one overall progress ring.
Deformed views rest the part on the bed: the lowest point is at z = 0 at any exaggeration.

*Warp on the bed* and *Distortion after removal* are coloured like a scan-inspection deviation map:
the signed distance of the warped surface from the original, along each face's outward normal. Blue
means sunk into the original surface; then cyan, green at zero, yellow, and red for standing proud of
it. The scale is ± a round number that fits the largest deviation, or a value you type under *Scale ±*.
Values past it show in a darker blue or red cap. The automatic scale is never under ±0.05 mm, so
deviations too small to print or measure stay green. *Stepped* draws the colours in bands, like a contour
map. On the bed, the reference is the part as placed. After removal, the warped part is best-fit
aligned to the original first. These two views draw the part's own mesh, split into triangles about
half a voxel across. Each vertex moves by the displacement interpolated from the simulation's voxel
nodes, so the shape is smooth but the colours vary only over a voxel or so. The other views show the
voxels themselves.

## Orienting parts

Pick a part (click it) and turn it under *Orient* in the Model panel: ±90° about X, Y or Z, any angle
about one of them, *Lay on face* (click a flat face in the view to put it down on the bed) or *Reset*
to the file's orientation (a project's parts start as the project placed them). A turned part drops onto
the bed and stays on its plate; turning clears the results, as moving does. *Auto-orient*, like Bambu
Studio's, tries every side the part can rest on (the faces of its convex hull, plus the six axis
directions) and scores each: overhang steeper than 45° and the support under it count most, then a
large flat bottom, then a low height; a side it would topple from (its centre of mass not over what it
rests on) is a last resort. It only tips the part, so it keeps facing the way it did. *Whole plate*
does every part on the plate. It runs in the worker (`src/io/orient.ts`). In resin mode *Auto-orient*
raises and tilts the part instead (see *Resin mode*).

## Using your own slicer presets (FDM: Bambu Studio, OrcaSlicer or PrusaSlicer)

Under *Printer & profile*, set **Presets from** to Bambu Studio, OrcaSlicer, PrusaSlicer 2 or
PrusaSlicer 3 (preview).

- **Run locally (`npm run dev` / `npm run preview`)**: WarpSim's local server finds the slicer's data
  folder itself (`%APPDATA%\BambuStudio`, `%APPDATA%\OrcaSlicer`, `%APPDATA%\PrusaSlicer`,
  `%APPDATA%\PrusaSlicer3-dev`; `~/Library/Application Support/…` on macOS, `~/.config/…` on Linux)
  and reads it on every start. Nothing to pick.
- **Hosted as a static site**: a web page cannot search the disk, so choose the folder once.
  Chrome / Edge remember it and rescan on start, after one permission click if the browser asks
  again. Other browsers use a folder upload.

WarpSim reads the system presets of your install plus your user presets (`user/<id>/machine|filament|process`).
It resolves `inherits` / `include` the way the slicer does and lists your presets first. Picking a
filament then sets temperatures, part / aux / exhaust fans, chamber temperature and the layer-time fan
curve from that preset. A user machine preset can, for example, switch the aux fan off.

The chamber / exhaust fan does not simply follow the filament's "exhaust fan speed during print"
(70% in almost every Bambu profile, PLA included). The slicer only sends that speed when the printer
has *Support air filtration* (of Bambu's printers, only the X1E) and the filament has *Activate air
filtration*. Otherwise the printer's start g-code decides:
- **H2C / H2D / H2S / H3C / X2D / P2S / P3C**: with the chamber heated to 40 °C or more, the fan is off
  (air duct on heating / recirculation). Otherwise it runs auto-cooling, venting to hold about 40 °C
  (about 50 °C for Bambu PETG-class filaments).
- **X1 / X1C / P1S**: about 70% for PLA on a bed above 45 °C, otherwise off.

WarpSim models this as *Off*, *Auto-cooling* (a thermostat) or *Fixed speed*, and shows why next to
the setting (`chamberFanFor` in `src/io/bambu.ts`).
The last read is cached per slicer in IndexedDB, and the last printer / filament / process choice is restored.

OrcaSlicer 2.4+ keeps its system presets in one binary cache per vendor (`system/<Vendor>.opc`).
`src/io/orcaOpc.ts` reads them, following Orca's `PresetCacheFormat.cpp` (cache format version 2).
Orca vendors inherit from each other: Voron printers use the OrcaFilamentLibrary filaments, for example.
Non-Bambu printers work too: the bed size and aux fan come from the machine preset. Profiles do not
say whether a printer is enclosed, so that is a guess, with a switch under *Cooling*.

**PrusaSlicer 2.x** (`src/io/prusa/ini.ts`) keeps its system presets as INI vendor bundles
(`vendor/<Vendor>.ini`, `*abstract*` sections, several parents per preset) and user presets as complete
INI files (`printer|filament|print/<Name>.ini`). Printers are taken with their 0.4 mm nozzle; a filament
or print goes with the printers its `compatible_printers_condition` admits (`src/io/prusa/expr.ts`
evaluates it against each printer's resolved preset). Prusa keys are translated to the ones WarpSim
reads (`src/io/prusa/keys.ts`): percentage speeds resolve against the speed they refer to, the one bed
temperature applies to every sheet, and with *fan always on* off the part fan is off on slow layers.

**PrusaSlicer 3** (the 3.0 preview builds keep their data in `PrusaSlicer3-dev`, a release in
`PrusaSlicer3`) stores presets as YAML trees of conditional variants (`presets/local/<repo>/<Vendor>`
for the system copy, `presets/user/…` for yours). `src/io/prusa/presets3.ts` ports PrusaSlicer's
evaluator: for each printer of the vendor, with its plain 0.4 mm nozzle and a smooth and a textured PEI
sheet, it works out which presets exist and their values. A preset whose values differ between printers
is listed once per printer, as `<name> @<model>`. If the data folder has no system copy yet, the local
server reads the one in the PrusaSlicer 3 install. The YAML parser is loaded only for PrusaSlicer 3.

*Import settings* also takes PrusaSlicer project 3MFs (2.x `Metadata/Slic3r_PE.config` with
per-object settings from `Slic3r_PE_model.config`; 3.x `Metadata/PrusaSlicer3_project.json`) and
PrusaSlicer `.ini` presets or exported configs.

The local server only answers same-origin `GET /__slicers[/<slicer>]` requests. It is read-only
and strips g-code and other unused keys.

## How the FDM simulation works

1. **Voxelise** the mesh (ray-parity fill) on a grid whose layer height is a multiple of the profile's
   layer height. Each voxel gets a solid fraction from walls, top/bottom shells and sparse infill.
2. **Thermal history** (`src/sim/thermal.ts`): explicit finite-volume heat conduction, layer by layer.
   Material is deposited at nozzle temperature in a serpentine order. Bed contact, natural convection,
   part fan, aux fan and exhaust fan are applied to exposed faces. Fan speeds follow Bambu's logic:
   `close_fan_the_first_x_layers`, min/max interpolated between `slow_down_layer_time` and
   `fan_cooling_layer_time`, plus slow-down for short layers. The chamber temperature comes from bed
   heat, door / lid, the chamber fan (off, a fixed speed, or auto-cooling that vents only above its set
   temperature) and an optional chamber heater.
   The part sits on the plate *surface*, which runs cooler than the bed set point: the sheet, magnet and
   coating (*Plate resistance*) lose heat to the air above. On an open frame, room drafts add convection
   to every surface and sweep away most of the warm air over the bed, so the plate surface runs about
   7 °C under a 100 °C set point (about 3 °C in an enclosure).
3. **Stress relaxation**: each voxel tracks how much of its thermal shrinkage below the stress-free
   temperature (≈ Tg: ABS 105 °C, ASA 104 °C, PLA 60 °C, PC 145 °C) creep has relaxed away. The time
   constant is about 100 s at Tg (how a DSC glass transition is defined) and grows ~1 decade per 3.5 K
   below it (WLF-like). Material held just under Tg by the bed forgets its stress. Material well under Tg,
   like the upper layers in a 45–65 °C chamber, keeps it. Stiffness fades over the last 10 K below Tg.
4. **Mechanics** (`src/sim/mechanics.ts`, `fem.ts`, `multigrid.ts`): linear voxel FEM with 8-node
   bricks using incompatible modes, so thin plates bend correctly. It is solved by CG with a geometric
   multigrid preconditioner. Every level is stored as 3×3 blocks to each node's 27 grid neighbours,
   and the levels' layout is worked out once per part, so each solve only refills the numbers. The
   solver's loops read a packed copy holding only the blocks a node has (a thin shell leaves about
   half of the 27 empty): with all cores busy the solves wait on memory more than on arithmetic. The
   multigrid smoothing reads a 32-bit copy of it, half as much again; it only preconditions, so CG
   still converges on the exact operator and answers move by about one part in a billion.
   The default resolution is *Fast* (~4k voxels): it matches the scanned test prints as well as
   *Normal* (~12k) does, in about a third of the time.
   For separate build items, all three resolutions check that each item survives
   voxelization and shares no cells or mechanical nodes with another item.
   WarpSim retries with a finer horizontal grid when needed, which can increase
   runtime. If it still cannot separate the items, try a finer resolution,
   increase the gap or simulate the items separately. This check requires
   separate build items and cannot distinguish shells within one object.
   - *On the bed*: the first layer is bonded with springs. Bonds whose peel load (averaged over a
     10 mm process zone) exceeds the plate's adhesion let go, iterating as the peel front advances.
     The brim adds bond area along the outline, levelling off with width: a one-layer brim's hold is
     mostly in its first ~5 mm, and it can pass on no more than its thin join to the part carries
     (8 MPa over the first layer's height), so past a few mm on a strong bond the part would tear off
     its brim instead. Neither is fitted to prints yet: all the scanned calibration pieces had none.
   - *The build*: every *Build step* (10 mm by default) the part printed so far is solved on the bed,
     and the next step's material is laid stress-free onto it as it is by then: shrunk wherever it
     has cooled and the bed does not hold it. So upper layers start out shorter than the bed-held
     bottom. That layer-on-layer mismatch is what pulls a tall part's edges up on the bed and leaves
     a large bottom face bowed after removal. Parts lower than one step skip this.
     A real layer lands on a body its own heat has just softened and expanded again, so the true
     per-layer mismatch is smaller than these steps-apart solves give. The step length stands in for
     that: it is a calibration value, not a mesh setting, and finer steps lock in more.
   - *After removal*: the free part under its residual (unrelaxed and layer-on-layer) strain, with
     uniform shrinkage removed (the slicer's shrink compensation handles that). Curl from edges that
     let go on the bed is added on top: later layers were laid onto the lifted shape, so it stays.
5. **Metrics**: peel risk (bond load / strength at the worst edges, fully bonded), corner lift and
   detached area, bottom flatness after removal, knock-over load, and a single warp score used by the optimizer.
   With several parts on the plate, each part's bottom flatness is measured against its own best-fit
   plane and the worst part is reported.

**Knock-over load** checks each connected part separately. A horizontal push at its full height
creates a turning moment. WarpSim estimates resistance along the weakest direction of the bonded
footprint, including the strength of the brim joint. The percentage compares those moments.
At 70% the app warns and Optimize starts penalizing the load. At 100% the assumed push reaches
the estimated limit and the penalty increases. Optimize can try a brim, glue on compatible plates,
and bed temperatures within the profile limits.

The default 1 N push is an uncalibrated assumption. Change **Sideways nozzle force** under
**Material model & calibration**, or set it to zero to disable this check. Simulate counts only
the bonds still attached after thermal peeling. It checks both the overall footprint and
how much more load each bonded area can take after thermal stress. The lower limit sets
the percentage. A push at that limit can start more peeling without necessarily toppling
the part. Hover over the assumed force for the estimated limit in newtons.
Optimize and Sensitivity use the intact base
and score thermal peel separately. Run Simulate to check the remaining margin. The model excludes
toolpath collisions, dynamic impacts and supports absent from the mesh. The percentage does
not predict failure probability.

The optimizer and sensitivity sweep use the fast resolution, the bonded-only solve ("quick mode") and
at most 4 creep slices per build step, which rank settings as full runs do (ten setting changes on a
helmet shell and an open tray ranked the same as at 16 slices, scores within 1.5%). Their runs go to a
pool of workers, a search round at a time. WarpSim uses one worker for every two CPU threads
the browser reports, with a minimum of 1 and a maximum of 8. The thermal and solver loops
use WebAssembly when available, with a TypeScript fallback. Settings that differ only in glue stick,
brim or chamber controls share a bed solve if the chamber temperature and airflow are the same.
Each setting still gets its own score.

Optimize can start the removal sweep in the first round if a worker is free. From the second
round it tries the best settings so far and keeps the sweep as long as the same bed solve applies.

After the first round, Optimize combines the changes that helped. If a worker is free,
it also tries that combination with the helpful fan settings pushed to their limits.
With fewer than six workers, Optimize adds one run to try those limits even when all
workers are busy. This can mean a short extra wait. Later rounds can step back from the limits.

We compared the new search with Optimize before the 1.8.0 speedups. On a Ryzen 7 5800X
with an RTX 3080, median times in Chrome with 8 workers fell from 154.80 to 73.98 s
for a tall shell (23,618 voxels),
from 228.33 to 97.62 s for a 230 × 180 × 180 mm tray and from 67.34 to 34.31 s for a
160 × 100 × 30 mm tray. A 30 × 30 × 20 mm block ran on the CPU and went from 23.18 to 8.62 s.
For these four parts, the recommended settings and scores matched 1.8.0. On other parts,
the new search can recommend slightly different settings.

A brim costs the search 0.05 of score
per mm (it takes cleaning off and can mark the edge), so it suggests one only as wide as it pays for.
The part fan's min and max speeds are listed but start unticked: less part fan can leave overhangs,
bridges and small features drooping or rough, so the search only trades them for warp if you tick them.

Wall loops, bottom and top shell layers and sparse infill also start unticked in **Optimize** and
**Sensitivity**. Reducing any of them can weaken a print. The usual lower limits are 2 walls,
3 layers on each face and 10% infill. A lower starting value stays in range. Optimize charges
0.04 per wall, 0.01 per shell layer and 0.008 per percentage point of infill changed in either
direction. These costs help it ignore small gains and do not change the displayed warp score.

Optimize checks each of these unticked settings above its lower limit on the selected plate.
It tries the limit and, when distinct, the midpoint rounded down. Spare workers can start these
checks during the search. Only checks for the final settings count towards the displayed
simulation total, and any still needed run alongside the final ranking. If a change
lowers the simulated warp score by more than its cost plus 0.005, Optimize shows the value
with the largest gain after costs and the score drop before costs. Each change is tested
separately, so the gains need not add up.

**WarpSim does not measure strength.** If the trade-off makes sense for your part, choose
**Tick these settings and optimize again**. This adds the suggested ticks and searches from
your current settings. It does not apply either result. Only **Apply** changes the print settings.

On a mixed plate, the largest value represents the current setting. Leaving it unchanged keeps
each object's value. A change tries one value for all objects on the selected plate and charges
for the largest change to any object. **Apply** writes that value only to those objects.

## FDM calibration status: read this

WarpSim has been checked against 21 test pieces from eleven prints on a Bambu Lab H2D, all on the
Textured PEI plate: watched during the print (a slip of paper slid under an end counts as lifting,
about 0.1 mm), and most of them scanned after removal. Each set is in `calibration/`, with its print
files, WarpSim's prediction, the scans and what was changed afterwards:

| Set | Plastic | What it tests |
|---|---|---|
| `asa-bar-h2d` | ASA | a thin bar and a tall block, four bed / chamber settings |
| `asa-thin-h2d` | ASA | thin bars on their own, with the chamber heated |
| `pla-petg-h2d` | PLA, PETG | a thin bar and a 150 mm square plate per plastic |
| `petg-wall-h2d` | PETG | a block and a thin wall, then the same with the door open and fans up |
| `petg-back-h2d` | PETG | a real part: a curved helmet shell standing on its rim |
| `pc-pa6cf-h2d` | PC, PA6-CF | the ASA set's bar and block per plastic, with glue stick and the chamber heated |

What has been fitted to them: how fast the plastic creeps (relaxes its stress) below its glass
transition, how much a layer laid onto a cooler part locks in (the *Build step*), how hard PETG
grips Textured PEI, how hard PC and nylon grip it with glue stick, and where PC's stress sets in. `calibration/joint-fit.ts` scores the shape after removal against 12 scanned pieces
at once; the ASA bars' bow is matched to about 0.14 mm rms. `calibration/verdict.mjs` scores the yes/no
question, piece by piece: every piece that lifted (9 of 9) is called lifting. Of the 12 that stayed down,
7 are called holding, 4 close to lifting and 1 lifting: on purpose, the verdict errs to "lifts".

Still guesses, so trust them less:

- **Other printers.** Every print so far was on the H2D. Open frames, other enclosures, other fans and
  chamber heaters follow the same physics, but none of it is checked yet.
- **Other plates.** The grip of every plate but Textured PEI is a judgement, not a measurement, and so is
  glue stick for every plastic but PC and nylon.
- **Brims.** No calibration piece had one.
- **ABS and other plastics** have not been test-printed yet. PC and nylon have, but only with glue stick
  and a heated chamber, and nylon only as PA6-CF: without glue, and plain nylon, are still the handbook
  guess.

All the constants are exposed under *Material model & calibration*. The trends are also checked in
`test/sim.test.ts` and `scripts/calibrate.ts`:

- ABS warps more than PLA.
- Closing the door or heating the chamber reduces warping.
- The aux fan and an open frame increase it.
- A brim, glue and a hotter bed help.
- PC is very hard without a heated chamber.

`scripts/calibrate.ts` lists the expected peel risks for printers not yet tested. They are judgement,
not measurements: an open P1P lifts a 150 mm ABS plate (≈ 1.2), an enclosed X1C just holds it (≈ 0.95),
and a 200 mm ASA bar lifts on an open frame (≈ 1.7) but holds in a 65 °C chamber (≈ 0.5). Before the 2026-12 recalibration,
ABS and ASA were treated as stress-free at about 100 °C. With their 100 °C beds, that made the bottom
layers soft and stress-free, so open frames came out *better* than enclosed printers.

## FDM limitations / roadmap

- The build is solved in steps of *Build step* mm, not layer by layer, and the step length sets how
  much layer-on-layer mismatch is locked in. It is fitted to the ASA blocks (30 mm tall); how well it
  carries over to thin walls and tall shells is still open.
- Peel uses a stress criterion averaged over a fixed length, not a fracture-energy model.
- No supports in FDM mode. They hardly change whether the base lifts, but an overhang that rests on
  supports is simulated as hanging free.
- Fan airflow is a direction-weighted heat-transfer coefficient, not CFD.
- Bambu profile values in `src/data/bambu-presets.json` are extracted from the local Bambu Studio
  install (settings only, inheritance resolved, `src/io/profiles.ts`). Per-extruder / nozzle-variant
  arrays use their first entry.
- A curved outline is drawn in voxels, so its edge is a staircase, and a single step can read as a
  small lift on its own. Look at where a lift is before trusting a tiny one.
- *Optimize* and *Sensitivity* run fast, bonded-only solves to rank settings. They put peel a little
  lower than a full run, so simulate their suggestion before printing it.
- *Optimize* does not switch off an automatic chamber fan on Bambu printers. It estimates warp
  only. Check that any suggested wall, shell or infill changes meet your strength requirements.
- Calibration: more printers, plates, plastics and brims (see *FDM calibration status*).

## Resin mode

Switch **FDM / Resin** at the top to check a part for a bottom-up resin printer (MSLA, DLP or SLA: the
part hangs upside down from the plate and every layer is peeled off the film at the bottom of the vat).
The loaded parts stay; the settings, results and views change. Pick the printer, resin and release
(FEP, nFEP, ACF, a tilting vat, a flexible film, HeyGears' heated tank), and the layer height,
exposures, lift and resin temperature. Built in: HeyGears UltraCraft Reflex RS, Elegoo Saturn 4 Ultra
16K, Anycubic Photon Mono M7 Pro, Phrozen Sonic Mighty 12K, Original Prusa SL1S Speed and Formlabs
Form 4 (`src/resin/printers.ts`); a generic standard resin and Sunlu ABS-Like (`src/resin/resins.ts`).

### What it checks

The part is sliced at the printer's pixel size (or read from a sliced file) and checked layer by layer,
walking up from the plate the way the print grows (`src/resin/layerscan.ts`, `issues.ts`, `peel.ts`,
`cure.ts`):

- **Islands**: a piece that starts in mid-air, with nothing printed so far joining it to the plate. Only
  the film holds it until something reaches it.
- **Overhangs**: cured pixels with nothing on the layer below within the overhang reach (2 mm on the
  measured printer), and downward faces too flat to build on their own.
- **Suction cups**: an empty region closed toward the plate and open toward the film. Each lift pulls
  a vacuum in it.
- **Resin traps**: a void still sealed when the print ends. It keeps liquid resin inside.
- **Peel risk through supports and necks**: every piece of every layer is pulled by the film over its
  area, plus the suction of any open cup it rings. That pull is followed down through what is already
  printed to the plate, shared among parallel supports and added up where they join. Every section it
  passes is checked: pull ÷ (area × the green resin's strength). A thin support tip or a narrow neck in
  the part is where it tears.
- **Plate grip**: each separate body's bottom layers must hold against its worst layer's total pull.
- **Cure depth**: each layer's dose (light × time) must cure through the layer and well into the one
  before, or the layers don't bond.
- **Gaps that fill in**: under a downward face the light goes on into the resin, and the later layers
  shine through too, so the face grows down. A slot or gap under it shorter than that closes.
- **Curl**: the cure shrinkage that is locked in once a layer has gelled onto the one before, plus the
  less-cured skin under the surface, solved on the same voxel FE solver as FDM mode
  (`src/resin/curl.ts`). It shows on the plate, after removal and after post-cure. *Work out curl* can
  be turned off for a faster check.

The results show as tiles (peel risk, what to fix first), an Issues list, and views painted on the
part or cut away at any layer.

### Files

- **Models**: STL, 3MF, OBJ or PLY in millimetres, **with the supports in the mesh** (WarpSim checks the
  print as it will be, supports and all). From a slicer, export the supported part as an STL.
- **Sliced files**: Elegoo `.goo` and Prusa `.sl1` / `.sl1s`, checked from their own layer images with
  the settings the slicer wrote into them.
- Encrypted formats can't be read: newer CHITUBOX `.ctb` and HeyGears Blueprint `.ultx`. Export a
  supported STL from the slicer instead.

### Auto-orient, Auto-fix and Export

- **Auto-orient** turns each part for resin: raised on supports and tilted so that no large flat face
  lies parallel to the film, few faces need supports, few spots start in mid-air, the layers grow
  gradually and no cavity opens toward the film (`src/resin/orient.ts`). *Keep clean* marks a side of
  the part to keep free of support marks.
- **Auto-fix** (after Simulate) adds what the check asks for and checks the print again with it, a few
  rounds over: supports, each ending in a ball half sunk into the face, standing on the plate wherever
  a straight or tilted tip can reach it, on the part only where nothing else can; a raft under the
  supports on the plate, shaped like Blueprint Studio's (1 mm thick, its edge flaring out 45° from the
  plate so a scraper gets under it, with tapered holes between the supports; *Auto-fix stands supports
  on a raft* turns it off); a drain hole through a cup's floor or its thinnest wall, and a drain and a
  vent for a trap; a raft like that under a body whose own feet grip the plate too weakly; and, where a
  cup can't be drilled, the cup filled in solid (*Auto-fix fills cups it cannot vent* turns that off).
  Minor issues are left alone. (`src/resin/fix/`.)
- **Hollow** (per part) leaves walls as thick as you set: the cavity is found on a voxel grid, then its
  surface is moved to exactly that distance from the part's surface (`src/resin/hollow.ts`). A sealed
  hollow shows as a resin trap. **Drain holes** are placed by clicking the part: each is drilled
  straight in through the wall, 1 to 5 mm across, and every check and the export include them
  (`src/resin/partcut.ts`).
- **Export** saves the plate as it is now: turned, raised, hollowed, with your drain holes and
  Auto-fix's supports and holes, each of which can be left out. A model is saved as one STL or as a
  3MF with each part and its supports as their own objects. A sliced file is saved in its own format, with the fixes drawn into its layer
  images.

### Resin calibration status

Resin mode is fitted to three calibration plates printed on a HeyGears Reflex RS (heated tank, without
the pulsing module) with Sunlu ABS-Like resin at 0.05 mm layers. The plates, the predictions and what
was measured are in `calibration/resin-reflex/README.md` and `calibration/resin-reflex/runs.md`.

Measured on that printer and resin:

- **Peel stress**: the film pulls 0.009 MPa on new area (area that wasn't solid in the layer before),
  and 43% of that on area that was. A piece pulls hardest on the layer it first appears.
- **Green strength at tip contacts**: 0.47 MPa at a 0.5 mm contact, higher per mm² for thinner ones,
  as 1/√d over 0.3–0.8 mm.
- **Cup suction**: too small to see on the printer's force curve, so at most 0.001 MPa.
- **Overhang reach**: 2 mm (every ledge up to 2 mm printed full length).
- **Curl**: the less-cured skin under the top faces, plus a small share of the print shrinkage that
  locks in, from scans of 1–3 mm plates and walls before and after post-cure.

Still estimates, so trust them less:

- **Other films and printers**: their peel stress is from published load-cell measurements, not ours.
- **Plate grip**: not tested (a part that lets go of the plate takes the rest of the print with it).
- **Cure numbers**: each resin's penetration depth and critical dose are datasheet-style values, until
  a cure test.
- **The layers just after the raft**: on plate B they pulled two to three times what WarpSim gives. It
  isn't modelled yet.

Printed something after checking it in resin mode? Please
[report how it came out](https://github.com/Netami1/WarpSim/issues/new?template=resin-print-result.yml).

### Resin limits

- One printer and one resin are measured. Everything else starts from the measured numbers or from
  published values.
- Auto-fix's supports are WarpSim's own: columns with ball tips, some tilted at the top. Look them over in your
  slicer, or support the part there and check the result here.
- Hollowing and drain holes are for models only, not sliced files, and there is no infill or lattice
  inside a hollow.
- A sliced file's 3D view is rebuilt from its layers on a coarse voxel grid. The checks themselves read
  the file's own layer images.
- Curl is fitted on thin plates and walls only. A thick or large part's curl is less certain.
- Peel is a stress over each layer's area, not the film's real peel front, and the lift speed and
  resin temperature scale it by an estimated power law.

## License

WarpSim is free software under the GNU Affero General Public License v3.0 or later ([LICENSE](LICENSE)).
If you host a modified copy for others to use, you must offer them its source.
`src/data/bambu-presets.json` is derived from the system profiles shipped with
[Bambu Studio](https://github.com/bambulab/BambuStudio) (AGPL-3.0). Bambu Lab, Bambu Studio,
OrcaSlicer, Prusa Research and PrusaSlicer are their owners' names; WarpSim is not affiliated with or
endorsed by them.
The 3DBenchy sample (`public/samples/3DBenchy.stl.gz`, the unmodified STL, gzipped) is by
[Creative Tools](https://www.3dbenchy.com/), released under CC0 (public domain) in 2025. The resin sample "3DBenchy on supports"
(`public/samples/3DBenchy-supported.stl.gz`) is that Benchy turned by WarpSim's Auto-orient, raised 5 mm and supported
by its Auto-fix, made by `scripts/make-supported-benchy.ts`.
Resin mode's Export cuts holes with [manifold-3d](https://github.com/elalish/manifold) (Apache-2.0),
bundled into the built site.
