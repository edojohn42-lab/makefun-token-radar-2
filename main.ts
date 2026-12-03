// Token launch radar: the program behind the dashboard.
//
// It reads the sealed DefiLlama snapshot (the grader mounts it at /input/snapshot.json; locally pass
// --input <file|directory>), prices every protocol that records no token with the calibrated model in
// lib/model.ts, and lays the run out in the output directory:
//
//   board.json    the ranked board: rows, the watchlist it covers and the category distributions
//   data.js       the same board plus calibration and trading comparables, as the dashboard's data
//   dashboard/    this repository's dashboard, copied as handed in
//   screenshots/  this repository's screenshots, copied as handed in
//   dossier.json  the judge's dossier, written last with vendor/makefun-board.ts, because the scorer
//                 rebuilds it from the rest of the output and compares bytes
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The run is a pure function of the snapshot's bytes: no clock, no randomness and no network feed any
// figure, so two runs write the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, dashboardData, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));

/** The dossier caps the scorer holds a hand-in to; only the text cap shapes any bytes. */
const DOSSIER_CAPS = {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
} as const;

/** A screenshot's name as the dossier accepts it. */
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value of --name on the command line (either spelling), or the fallback when it is absent. */
function flag(name: string, fallback: string): string {
  const spaced = process.argv.indexOf(`--${name}`);
  if (spaced >= 0 && spaced + 1 < process.argv.length) return process.argv[spaced + 1]!;
  const joined = process.argv.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

const inputArg = flag('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed input at /input`);
}
const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const result = buildBoard(snapshot);
const issue = boardIssue(result.board, snapshot);
if (issue !== null) fail(`the model produced a board the gate refuses: ${issue}`);
const data = dashboardData(snapshot, result);

mkdirSync(outDir, { recursive: true });
writeFileSync(
  join(outDir, 'board.json'),
  `${JSON.stringify({ rows: data.rows, watchlist: data.watchlist, categories: data.categories })}\n`,
);
writeFileSync(join(outDir, 'data.js'), `window.RADAR=${JSON.stringify(data)};\n`);

/** Copy a directory tree into the output, names in sorted order, dot-names skipped: the copy is a function of the tree alone. */
function copyTree(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  const copied: string[] = [];
  const walk = (src: string, dst: string, rel: string): void => {
    mkdirSync(dst, { recursive: true });
    for (const name of readdirSync(src).sort()) {
      if (name.startsWith('.')) continue;
      const srcPath = join(src, name);
      const relPath = rel === '' ? name : `${rel}/${name}`;
      if (statSync(srcPath).isDirectory()) walk(srcPath, join(dst, name), relPath);
      else {
        copyFileSync(srcPath, join(dst, name));
        copied.push(relPath);
      }
    }
  };
  walk(from, to, '');
  return copied;
}

const dashboardFiles = copyTree(join(repoDir, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyTree(join(repoDir, 'screenshots'), join(outDir, 'screenshots'));
if (shotFiles.length < 3) {
  fail(`screenshots/ holds ${shotFiles.length} image${shotFiles.length === 1 ? '' : 's'}: the hand-in needs 3, the board, a detail view and a filtered view`);
}
for (const name of shotFiles) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: an image name is letters, digits and . _ -, 1 to 128 characters`);
}

writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, DOSSIER_CAPS));

const watchlistRows = result.board.filter((r) => r.watchlist).length;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols read, ${result.pre_token_count} record no token, ${result.board.length} ranked ` +
    `(${watchlistRows} of the ${snapshot.watchlist.length} watchlist, ${result.live.length} trading comparables set aside)\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${dashboardFiles.length} files), screenshots/ (${shotFiles.length} images) and dossier.json under ${outDir}\n`,
);
