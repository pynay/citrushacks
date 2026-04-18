import { mkdirSync, appendFileSync } from "node:fs";
import { fetchRawStudies, transformStudy } from "../src/lib/clinical-trials.js";
import { insertTrialsBatch, countTrials, getDb } from "../src/lib/db.js";
import type { Trial } from "../src/lib/types.js";

function readNumFlag(name: string): number | undefined {
  const eqArg = process.argv.find((a) => a.startsWith(`${name}=`));
  if (eqArg) return Number(eqArg.split("=")[1]);
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1]) return Number(process.argv[idx + 1]);
  return undefined;
}

function parseArgs(): { preview: boolean; limit?: number; pageSize?: number } {
  const preview = process.argv.includes("--preview");
  const limit = readNumFlag("--limit");
  const pageSize = readNumFlag("--page-size");
  return { preview, limit, pageSize };
}

async function main() {
  const { preview, limit, pageSize } = parseArgs();
  getDb();

  console.log(`[ingest] fetching RECRUITING trials${limit ? ` (limit ${limit})` : ""}...`);
  const raw = await fetchRawStudies({
    limit,
    pageSize,
    onPage: (p, total) => console.log(`[ingest]   page ${p}, ${total} studies so far`),
  });
  console.log(`[ingest] fetched ${raw.length} studies`);

  if (preview) {
    const first = raw[0];
    if (!first) {
      console.log("[ingest] no studies returned");
      return;
    }
    console.log("\n=== RAW STUDY SHAPE (first result) ===\n");
    console.log(JSON.stringify(first, null, 2));
    console.log("\n[ingest] preview mode — no inserts performed");
    return;
  }

  const trials: Trial[] = [];
  const skipped: unknown[] = [];
  for (const study of raw) {
    const t = transformStudy(study);
    if (t) trials.push(t);
    else skipped.push(study);
  }

  mkdirSync("logs", { recursive: true });
  for (const s of skipped) {
    appendFileSync(
      "logs/ingest-errors.jsonl",
      JSON.stringify({ timestamp: new Date().toISOString(), reason: "missing required field", study: s }) + "\n",
    );
  }

  insertTrialsBatch(trials);

  const total = countTrials();
  console.log(`\n[ingest] inserted/updated ${trials.length} trials`);
  console.log(`[ingest] skipped ${skipped.length} (see logs/ingest-errors.jsonl)`);
  console.log(`[ingest] db now holds ${total} trials`);

  if (trials.length > 0) {
    console.log("\n=== SAMPLE (first 2 trials) ===");
    console.log(JSON.stringify(trials.slice(0, 2), null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
