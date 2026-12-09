# WarpSim

A browser-native FDM warping simulator. Load an STL / 3MF / OBJ / PLY, pick a Bambu Lab printer,
filament and process profile (or import your own presets or a Bambu Studio project 3MF), and see
where the part will lift off the bed while printing and how it will distort after removal. Then use
**Sensitivity** to see which settings matter for *this* part, and **Optimize** to search for settings
that minimise warping.

**Try it: <https://netami1.github.io/WarpSim/>**

Everything runs client-side (a Web Worker does the simulation): models and presets never leave your
computer, and it can be hosted as a static site.

> **Beta.** The model is fitted to test prints from one printer (a Bambu Lab H2D) on a Textured PEI
> plate. See *Calibration status* below for how well it does and where it is still a guess.
> When it is unsure whether a part stays down, it leans to "lifts". Tried it on a print? Please
> [report how it came out](https://github.com/Netami1/WarpSim/issues/new/choose): results from other
> printers and plates are what the model needs most.

```
npm install
npm run dev        # http://localhost:5173
npm test           # physics trend tests (Node ≥ 18)
npm run build      # static site in dist/
npm run profiles   # regenerate the built-in presets (src/data/bambu-presets.json) from a local Bambu Studio install
```

## Hosting

`npm run build` writes a static site to `dist/` with relative paths, so it works from any folder of any
static host. `.github/workflows/pages.yml` tests, builds and publishes it to GitHub Pages on every push
to `main` (turn on *Settings > Pages > Source: GitHub Actions* once). The hosted copy does everything
the local one does except find your slicer presets by itself: there you pick the slicer's folder once
(see below).

## Plates and parts

Like Bambu Studio, WarpSim shows every plate of a project 3MF: plates in a grid of ceil(√n) columns,
one plate size plus 20% apart (`src/io/plates.ts`). Parts keep the plate and position the project gave
them. Drag a part to move it anywhere, onto another plate or off the plates. Click a plate, or use
the *Plate* menu, to select it. Only the selected plate is simulated, with all its parts together, as
one print. Parts that stick out past a plate edge show in amber. A part belongs to the plate under
its centre. *Add plate* adds an empty plate. Moving parts or switching plates clears the results.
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
does every part on the plate. It runs in the worker (`src/io/orient.ts`).

## Using your own slicer presets (Bambu Studio or OrcaSlicer)

Under *Printer & profile*, set **Presets from** to Bambu Studio or OrcaSlicer.

- **Run locally (`npm run dev` / `npm run preview`)**: WarpSim's local server finds the slicer's data
  folder itself (`%APPDATA%\BambuStudio`, `%APPDATA%\OrcaSlicer`; `~/Library/Application Support/…`
  on macOS, `~/.config/…` on Linux) and reads it on every start. Nothing to pick.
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

The local server only answers same-origin `GET /__slicers[/bambu|/orca]` requests. It is read-only
and strips g-code and other unused keys.

## How the simulation works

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
   detached area, bottom flatness after removal, and a single warp score used by the optimizer.
   With several parts on the plate, each part's bottom flatness is measured against its own best-fit
   plane and the worst part is reported.

The optimizer and sensitivity sweep use the fast resolution, the bonded-only solve ("quick mode") and
at most 4 creep slices per build step, which rank settings as full runs do (ten setting changes on a
helmet shell and an open tray ranked the same as at 16 slices, scores within 1.5%). Their runs go to a
pool of workers, one per CPU core up to 8, a search round at a time. Glue stick and brim only set how
much the bonds hold, and a quick run solves the part fully bonded, so settings that differ only in
those two are run once and the rest scored from that run's bed solve in milliseconds, to the same
answer. The removal sweep (one long run, the last step) starts on a free worker from the second round
on, for the best settings so far, and starts again if a round finds better ones. A 220 mm helmet dome
(116 mm tall) optimises in under 2 minutes on an 8-core desktop, where it took about 6. A brim costs the search 0.05 of score
per mm (it takes cleaning off and can mark the edge), so it suggests one only as wide as it pays for.
The part fan's min and max speeds are listed but start unticked: less part fan can leave overhangs,
bridges and small features drooping or rough, so the search only trades them for warp if you tick them.

## Calibration status: read this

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

## Known limitations / roadmap

- The build is solved in steps of *Build step* mm, not layer by layer, and the step length sets how
  much layer-on-layer mismatch is locked in. It is fitted to the ASA blocks (30 mm tall); how well it
  carries over to thin walls and tall shells is still open.
- Peel uses a stress criterion averaged over a fixed length, not a fracture-energy model.
- No supports. Parts can be moved and turned but not scaled.
- Fan airflow is a direction-weighted heat-transfer coefficient, not CFD.
- Bambu profile values in `src/data/bambu-presets.json` are extracted from the local Bambu Studio
  install (settings only, inheritance resolved, `src/io/profiles.ts`). Per-extruder / nozzle-variant
  arrays use their first entry.
- A curved outline is drawn in voxels, so its edge is a staircase, and a single step can read as a
  small lift on its own. Look at where a lift is before trusting a tiny one.
- *Optimize* and *Sensitivity* run fast, bonded-only solves to rank settings. They put peel a little
  lower than a full run, so simulate their suggestion before printing it.
- *Optimize* does not try infill, or switching the chamber fan off on Bambu printers that run it
  automatically. Try those by hand.
- Calibration: more printers, plates, plastics and brims (see *Calibration status*).

## License

WarpSim is free software under the GNU Affero General Public License v3.0 or later ([LICENSE](LICENSE)).
If you host a modified copy for others to use, you must offer them its source.
`src/data/bambu-presets.json` is derived from the system profiles shipped with
[Bambu Studio](https://github.com/bambulab/BambuStudio) (AGPL-3.0). Bambu Lab, Bambu Studio and
OrcaSlicer are their owners' names; WarpSim is not affiliated with or endorsed by them.
The 3DBenchy sample (`public/samples/3DBenchy.stl.gz`, the unmodified STL, gzipped) is by
[Creative Tools](https://www.3dbenchy.com/), released under CC0 (public domain) in 2025.
