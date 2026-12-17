# First solid layer over 10% gyroid

On the five PLA and PETG calibration jobs, changing the first roof layer's
heat input and mechanical properties does little to explain the excess curl.
There is a large short-lived thermal response in the simulation. The scans
cannot tell us whether the real bridge retains stress from that interval.
No default parameters changed.

## What the slicer commanded

[Path measurements](bridge-paths.csv) use the archived Bambu Studio CLI slices.
The first broad bridge is layer 11, 16 or 21 on the 3, 4 or 5 mm plate. The 2 mm
plate has no sparse core. The nominal Z step stays 0.2 mm even though the bridge
feature reports 0.4 mm strand height. The bridge uses 1.398–1.401 times the
extruder travel of the next internal solid fill on the original 120 mm plates.
It takes about 624 s of extrusion at commanded feed rates versus 149 s PLA or
156 s PETG on that next fill. The part fan goes from 60% to 100% for PLA and
20% to 50% for PETG. These are commands, not measured flow, speed or airflow.

Each long bridge pass crosses the preceding layer's gyroid roads. These are
centreline spacings between consecutive crossings on straight passes longer than
30 mm. They exclude the ends and turns, ignore bead width and lower layers, and
do not directly measure unsupported length or droop.

| Plate | Original angle | Median spacing | 95th percentile | Rotated angle | Rotated 95th |
|---|---:|---:|---:|---:|---:|
| 3 mm | 165.7° | 5.63 mm | 20.57 mm | 169.5° | 23.48 mm |
| 4 mm | 111.4° | 5.35 mm | 8.24 mm | 73.0° | 7.79 mm |
| 5 mm | 58.0° | 5.47 mm | 13.52 mm | 57.2° | 13.54 mm |

Angles are relative to bed X modulo 180°. The original PLA and PETG slice
directions agree. The rotated PETG check slice changes the 4 mm direction by
38.4°. The actual printer job could differ if resliced. Keep the rotated scans
out of this fit. Compare all four signed corners and the principal directions
of the bed-face curvature in bed coordinates alongside the usual corner mean.
An axis following the bridge direction would warrant a fixed-location test
with different bridge angles and verified G-code.

## Model comparisons

[Signed predictions](bridge-study.csv) at normal resolution, original creep law,
internal radiation off. The 16 pieces include two companion bars, two 150 mm
plates, and twelve 120 mm plates. The second score only covers the nine
120 mm plates with sparse cores. The 3 mm warm PETG plate had 0.07 mm more
curl than the 4 mm plate in the scans. The thermal trial still predicts the
4 mm plate curls 0.025 mm more than the 3 mm plate.

| Trial | All 16 RMS (mm) | Nine sparse RMS (mm) |
|---|---:|---:|
| Original | 0.10174 | 0.07859 |
| Replace bridge-layer schedule only | 0.10034 | 0.07661 |
| Schedule plus local bridge fan | 0.10034 | 0.07662 |
| Plus mass-weighted sublayer mixing, ordinary mass | 0.10035 | 0.07661 |
| Thermal trial, same mixing with 1.4× bridge mass | 0.09998 | 0.07651 |
| Thermal plus half nominal bridge stiffness | 0.09953 | 0.07607 |
| Thermal plus 1.4× nominal bridge stiffness | 0.10027 | 0.07678 |
| Thermal plus axial birth strain −0.1% | 0.10053 | 0.07707 |
| Thermal plus axial birth strain +0.1% | 0.09946 | 0.07598 |

The [trial](bridge.ts) estimates the duration of a bridge-containing layer from
successive M73 remaining-minute values. It groups the plate's deposition into
the bridge interval, orders voxels across the raster, and applies the elevated
fan only to that component during the interval. Other components get the rest of
the layer time. Extra mass changes heat capacity and the relative heat carried
in by each sublayer within the bridge slab. It does not change conductivity or
fill in the air beneath the span. Axial strain follows the measured direction
and is diluted by the bridge's stiffness share in the voxel. Stiffness scales
the bridge contribution isotropically. These four mechanical changes are
separate sensitivity tests, not measured properties or a sag model.

## Fixed-duration check and temperatures

Replacing only the bridge schedule adds about 23 min to the thickness jobs.
The [second check](bridge-clock.csv) uses M73 intervals for all 25 body layers,
with the remaining minute spread over partial grid layers. Both variants use the
bridge raster at the same times (195 min PETG, 191 min PLA). Adding the fan,
mass and mixing together changes the final corner metric by at most 0.003 mm.

The simulated central roof voxel waits 371–535 s before the next pass. Across
the six distinct material/thickness pairs the two variants differ by up to
27.5 °C five seconds after deposition, 9.5 °C after 30 s and 0.5 °C just before
the next layer. These are voxel averages, not strand temperatures. At normal
resolution the 0.6 mm voxel groups three layers. Layers 11, 16 and 21 are the
second, first and third sublayers of their respective voxels. Mixing depends
on that alignment. Mechanical relaxation uses end-of-slab snapshots and can
miss the early transient. The small final effect therefore applies to this
model, not necessarily to the real strand.

[Experimental work on PLA bridging](https://www.mdpi.com/2073-4360/18/2/261)
connects cooling, changing stiffness and buckling on much longer spans. It
motivates looking at directional shape, but does not supply a quantitative
strain or stiffness correction for these short, repeatedly supported spans.

## Reproduce

- `node calibration/bridge-paths.mjs` reads the four local original slices.
  Pass G-code paths as arguments to check other slices, including the rotated
  one. The ignored slicer outputs are only needed to remeasure the toolpaths.
- `npx vite-node calibration/compute/bridge-study.ts` writes JSON and CSV under
  the [compute results directory](compute/README.md).
- `npx vite-node calibration/bridge-clock.ts PETG3` prints both fixed-duration
  traces as JSON lines. Repeat for PETG3b and PLA4.
