// Token Radar — the entry program (Node 22, standard library only).
//
// Reads the sealed DeFiLlama snapshot, scores every rankable pre-token
// protocol with the radar-2 model (lib/model.ts), and writes the ranked
// board, the dashboard data, the dashboard files, the screenshots and the
// dossier into the output directory. No network, no clock, no randomness:
// two runs over the same snapshot write byte-identical files.
//
// Usage:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/input/snapshot.json
// Flags: --input <file or directory, default /input; a directory means
// its snapshot.json>, --output <dir>. Without --output, the
// MAKEFUN_OUTPUT_DIR environment variable is used, else /output.

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { scoreBoard } from "./lib/model.ts";
import type { SnapshotFile } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const TEXT_MAX_BYTES = 65536;
const DOSSIER_MAX_BYTES = 1572864;
const BOARD_MAX_BYTES = 8 * 1024 * 1024;
const SCREENSHOT_MAX_BYTES = 524288;
const DASHBOARD_MAX_FILES = 400;
const DASHBOARD_MAX_BYTES = 4194304;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function fail(message: string, code: number): never {
  console.error(`token-radar: ${message}`);
  process.exit(code);
}

function flagValue(argv: string[], flag: string): string | null {
  const at = argv.indexOf(flag);
  if (at === -1 || at + 1 >= argv.length) return null;
  return argv[at + 1] as string;
}

function resolveInput(raw: string): string {
  const path = resolve(raw);
  if (!existsSync(path)) {
    fail(`snapshot not found: ${path}`, 2);
  }
  if (statSync(path).isDirectory()) {
    const inside = join(path, "snapshot.json");
    if (!existsSync(inside)) {
      fail(`snapshot not found: ${inside}`, 2);
    }
    return inside;
  }
  return path;
}

function resolveOutput(argv: string[]): string {
  const fromFlag = flagValue(argv, "--output");
  if (fromFlag) return resolve(fromFlag);
  const fromEnv = process.env.MAKEFUN_OUTPUT_DIR;
  if (fromEnv) return resolve(fromEnv);
  return resolve("/output");
}

function copyTree(fromDir: string, toDir: string): void {
  mkdirSync(toDir, { recursive: true });
  const entries = readdirSync(fromDir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    const from = join(fromDir, entry.name);
    const to = join(toDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to);
    } else if (entry.isFile()) {
      copyFileSync(from, to);
    }
  }
}

function copyScreenshots(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) {
    fail(`screenshots directory not found: ${fromDir}`, 1);
  }
  mkdirSync(toDir, { recursive: true });
  const names = readdirSync(fromDir).sort();
  const copied: string[] = [];
  for (const name of names) {
    const from = join(fromDir, name);
    if (!lstatSync(from).isFile()) continue;
    const dot = name.lastIndexOf(".");
    const ext = dot === -1 ? "" : name.slice(dot).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) continue;
    if (!FILE_NAME.test(name)) {
      fail(`bad screenshot file name: ${name}`, 1);
    }
    copyFileSync(from, join(toDir, name));
    copied.push(name);
  }
  if (copied.length < 3) {
    fail(`need at least 3 screenshots, found ${copied.length}`, 1);
  }
  return copied;
}

function checkBoard(snapshot: SnapshotFile, result: ReturnType<typeof scoreBoard>): void {
  const rows = result.rows;
  if (rows.length < 100 || rows.length > 4000) {
    fail(`board has ${rows.length} rows, need 100 to 4000`, 1);
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  const values = new Set<number>();
  rows.forEach((row, i) => {
    if (!slugs.has(row.slug)) fail(`board row names an unknown protocol: ${row.slug}`, 1);
    if (seen.has(row.slug)) fail(`board row repeats a slug: ${row.slug}`, 1);
    seen.add(row.slug);
    if (row.rank !== i + 1) {
      fail(`board ranks are not 1..N in order at row ${i + 1}`, 1);
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      fail(`board row ${row.slug} has no positive whole-dollar value`, 1);
    }
    if (row.implied_value_usd > previous) {
      fail(`board is not sorted by implied value at rank ${row.rank}`, 1);
    }
    previous = row.implied_value_usd;
    values.add(row.implied_value_usd);
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length !== 6) {
      fail(`board row ${row.slug} does not carry exactly 6 farm steps`, 1);
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        fail(`board row ${row.slug} has a farm step outside 20-600 characters`, 1);
      }
    }
  });
  if (values.size < 2) {
    fail("board values are all the same, so it ranks nothing", 1);
  }
  if (result.watchlistCovered !== result.watchlistTotal) {
    const missing = snapshot.watchlist.filter((s) => !seen.has(s));
    fail(`board misses watchlist slugs: ${missing.join(", ")}`, 1);
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  const inputRaw = flagValue(argv, "--input") ?? "/input";
  const snapshotPath = resolveInput(inputRaw);
  const outDir = resolveOutput(argv);

  const entryDir = resolve(import.meta.dirname);
  const dashboardDir = join(entryDir, "dashboard");
  const screenshotsDir = join(entryDir, "screenshots");

  let snapshot: SnapshotFile;
  try {
    snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as SnapshotFile;
  } catch (err) {
    fail(`cannot read snapshot ${snapshotPath}: ${(err as Error).message}`, 2);
  }

  const result = scoreBoard(snapshot);
  checkBoard(snapshot, result);

  mkdirSync(outDir, { recursive: true });

  const boardText = `${JSON.stringify({ rows: result.rows }, null, 2)}\n`;
  if (Buffer.byteLength(boardText, "utf8") > BOARD_MAX_BYTES) {
    fail("board.json is over the 8 MiB cap", 1);
  }
  writeFileSync(join(outDir, "board.json"), boardText, "utf8");

  const payload = {
    asOf: snapshot.as_of,
    model: "radar-2",
    fit: result.fit,
    watchlistCovered: result.watchlistCovered,
    watchlistTotal: result.watchlistTotal,
    rowsCount: result.rows.length,
    earlyCount: result.earlyCount,
    liveCount: result.live.length,
    live: result.live,
    rows: result.rows,
  };
  writeFileSync(
    join(outDir, "data.js"),
    `window.RADAR = ${JSON.stringify(payload)};\n`,
    "utf8",
  );

  copyTree(dashboardDir, join(outDir, "dashboard"));
  const shots = copyScreenshots(screenshotsDir, join(outDir, "screenshots"));

  let dossier: Uint8Array;
  try {
    dossier = buildDossier(outDir, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: { max: 4, max_bytes: SCREENSHOT_MAX_BYTES },
      dashboard: { max_files: DASHBOARD_MAX_FILES, max_bytes: DASHBOARD_MAX_BYTES },
    });
  } catch (err) {
    fail(`dossier failed: ${(err as Error).message}`, 1);
  }
  if (dossier.length > DOSSIER_MAX_BYTES) {
    fail(`dossier.json is ${dossier.length} bytes, over the 1.5 MiB cap`, 1);
  }
  writeFileSync(join(outDir, "dossier.json"), dossier);

  const fit = result.fit;
  console.log(
    `Scored ${snapshot.protocols.length} protocols: ${result.watchlistTotal} watchlist, ` +
      `${result.rows.length} pre-token rows (${result.earlyCount} early, ${result.live.length} live-token set aside).`,
  );
  console.log(
    `Peer fit radar-2: log10(mcap/TVL) = ${fit.intercept.toFixed(3)} + ${fit.slope.toFixed(3)} * log10(TVL) over ${fit.n} live-token protocols.`,
  );
  console.log(
    `Wrote board.json, data.js, dashboard/, screenshots/ (${shots.length} files) and dossier.json to ${outDir}.`,
  );
}

main();
