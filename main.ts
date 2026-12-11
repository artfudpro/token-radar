// Launch Radar entrypoint (Node 22+, standard library only).
// Reads the frozen snapshot, ranks pre-token protocols with the peer-multiple
// model in lib/model.ts, and writes board.json, data.js, the static
// dashboard, screenshots and dossier.json into the output directory.
// Local run: MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

function option(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === `--${name}` && args[i + 1]) return args[i + 1]!;
    if (args[i]!.startsWith(`--${name}=`)) return args[i]!.slice(name.length + 3);
  }
  return fallback;
}

function copyPlainFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(to, name));
    names.push(name);
  }
  return names;
}

const inputArg = option('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`launch radar: snapshot not found at ${inputFile}\n`);
  process.exit(2);
}
const out = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`launch radar: board refused by local gate check: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board }, null, 2)}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));
const dashboardFiles = copyPlainFiles(join(root, 'dashboard'), join(out, 'dashboard'));
const shots = copyPlainFiles(join(root, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`launch radar: need 3 screenshots, found ${shots.length}\n`);
  process.exit(1);
}
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
process.stdout.write(
  `launch radar: ${snapshot.protocols.length} protocols, ${radar.pre_token} pre-token, ` +
    `${board.length} board rows, watchlist ${snapshot.watchlist.length}/${snapshot.watchlist.length} covered\n` +
    `launch radar: wrote board.json, data.js, dashboard (${dashboardFiles.length} files), ` +
    `screenshots (${shots.length}) and dossier.json to ${out}\n`,
);
