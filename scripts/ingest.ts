import "dotenv/config";
import { mkdirSync, appendFileSync } from "node:fs";
import { fetchRawStudies, transformStudy } from "../src/lib/clinical-trials.js";
import { insertTrialsBatch, getAllTrialIds } from "../src/lib/db.js";

function parseArgs(): { preview: boolean; limit?: number } {
  const preview = process.argv.includes("--preview");
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitArg
    ? Number(limitArg.split("=")[1])
    : limitFlag >= 0
      ? Number(process.argv[limitFlag + 1])
      : undefined;
  return { preview, limit };
}

async function main() {
  const { preview, limit } = parseArgs();

  console.log(`[ingest] fetching NSCLC RECRUITING trials${limit ? ` (limit ${limit})` : ""}...`);
  const raw = await fetchRawStudies({
    limit,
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

  const trials = [];
  const skipped = [];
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

  const existingCount = getAllTrialIds().length;
  insertTrialsBatch(trials);
  const newCount = getAllTrialIds().length;

  console.log(`\n[ingest] inserted/updated ${trials.length} trials`);
  console.log(`[ingest] skipped ${skipped.length} (see logs/ingest-errors.jsonl)`);
  console.log(`[ingest] db now holds ${newCount} trials (was ${existingCount})`);

  if (trials.length > 0) {
    console.log("\n=== SAMPLE (first 2 trials) ===");
    console.log(JSON.stringify(trials.slice(0, 2), null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
