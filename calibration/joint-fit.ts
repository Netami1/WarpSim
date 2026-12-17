// Scores WarpSim against every scanned calibration piece at once (the runs and measures are in fit-core.ts): the eleven ASA pieces
// (asa-bar-h2d/runs.md, and run 5's three bars in asa-thin-h2d/runs.md) and the four PLA/PETG pieces (pla-petg-h2d/runs.md), each modelled with the
// layout and settings it printed with and measured the way its scan was: bottom face after removal,
// levelled on its best-fit plane; a bar or block's outer 10 mm at each end minus its middle 20 mm; the
// plate's four 10 mm corner squares minus a 20 mm circle in its middle. Run from the repo root:
//   npx vite-node calibration/joint-fit.ts
// Options (environment):
//   CALIB='{"creepScale":5}'  calibration overrides, applied to every run (the shared settings)
//   MAT='{"PETG":{"relaxTau0":50}}'  per-material overrides, by the label in the table
//   PROC='{"printSpeed":50}'  process overrides, applied to every run
//   RES=fast|normal|fine (default normal), ONLY=ASA1,PETG2 (only those runs), JSON=1 (one JSON line)
//   SWAP='PLA1:ASA' runs that print with another material's filament (same layout, bed, room), to tell what the
//   layout does from what the material does; TOWER=30 adds a 10 x 10 mm tower that tall, away from both pieces
//   DRAWER=<project.3mf> adds the ABS drawer front (abs-drawer-h2d) as its box model, the project's settings
// For many passes in parallel (a sensitivity study, a refit), see calibration/compute/.
import { evalRun, prepareDrawer, rms, runIds, type Res, type Row, type RunOptions } from './fit-core';

const RES = (process.env.RES as Res) || 'normal';
const CALIB = process.env.CALIB ? JSON.parse(process.env.CALIB) : {};
const MAT: Record<string, any> = process.env.MAT ? JSON.parse(process.env.MAT) : {};
const PROC = process.env.PROC ? JSON.parse(process.env.PROC) : {};
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const spectrum = process.env.MAXWELL ? JSON.parse(process.env.MAXWELL) : undefined;
const opts: RunOptions = {
  spectrum,
  swap: Object.fromEntries((process.env.SWAP || '').split(',').filter(Boolean).map((p) => p.split(':'))),
  tower: process.env.TOWER ? Number(process.env.TOWER) : 0,
  drawer: process.env.DRAWER,
};

(async () => {
  await prepareDrawer(opts);
  const rows: Row[] = [];
  for (const id of runIds(opts)) if (!ONLY || ONLY.includes(id)) rows.push(...evalRun(id, { calib: CALIB, mat: MAT, proc: PROC }, RES, opts));
  const sel = (f: (r: Row) => boolean) => rms(rows.filter(f));
  const out = { calib: CALIB, mat: MAT, rmsAll: sel(() => true), rmsASA: sel((r) => r.mat === 'ASA'), rmsPP: sel((r) => r.mat === 'PLA' || r.mat === 'PETG'), rmsABS: sel((r) => r.mat === 'ABS'), rows };
  if (process.env.JSON) console.log(JSON.stringify({ ...out, spectrum }));
  else {
    if (spectrum) console.log('Experimental Maxwell spectrum', JSON.stringify(spectrum));
    const f = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
    console.log(`res ${RES}  calib ${JSON.stringify(CALIB)}  mat ${JSON.stringify(MAT)}`);
    console.log('| Run | Piece | Model | Scan | Model - scan | Chamber |\n|---|---|---|---|---|---|');
    for (const r of rows) console.log(`| ${r.id} | ${r.kind} | ${f(r.model)} | ${f(r.scan)} | ${f(r.model - r.scan)} | ${r.chamber.toFixed(0)} °C | ${r.minutes.toFixed(0)} min |`);
    console.log(`rms: all ${out.rmsAll.toFixed(3)}  ASA ${out.rmsASA.toFixed(3)}  PLA/PETG ${out.rmsPP.toFixed(3)}${opts.drawer ? `  ABS drawer ${out.rmsABS.toFixed(3)}` : ''} mm`);
  }
})();
