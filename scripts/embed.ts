import { getDb, getTrialsWithoutEmbeddings, getTrial, insertVector, vectorSearch } from "../src/lib/db.js";
import { embedBatch } from "../src/lib/gemini.js";

function buildEmbedText(nct_id: string): string {
  const t = getTrial(nct_id);
  if (!t) throw new Error(`Trial not found: ${nct_id}`);
  return [
    t.title,
    "",
    t.brief_summary ?? "",
    "",
    "Conditions: " + t.conditions.join(", "),
    "Interventions: " + t.interventions.map((i) => i.name).join(", "),
  ].join("\n");
}

async function main() {
  getDb();
  const pending = getTrialsWithoutEmbeddings();
  console.log(`[embed] ${pending.length} trials need embeddings`);
  if (pending.length === 0) return;

  const BATCH = 20;
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH);
    const texts = batch.map(buildEmbedText);
    console.log(`[embed]   batch ${Math.floor(i / BATCH) + 1}: ${batch.length} trials`);
    const embeddings = await embedBatch(texts);
    if (embeddings.length !== batch.length) {
      throw new Error(`Expected ${batch.length} embeddings, got ${embeddings.length}`);
    }
    for (let j = 0; j < batch.length; j++) {
      insertVector(batch[j], embeddings[j]);
    }
    if (i + BATCH < pending.length) await new Promise((r) => setTimeout(r, 1000));
  }

  const sample = pending[0];
  const vec = (await embedBatch([buildEmbedText(sample)]))[0];
  const results = vectorSearch(vec, 1);
  console.log(`\n[embed] sanity: searched for ${sample}, got ${results[0]?.nct_id} at distance ${results[0]?.distance.toFixed(6)}`);
  if (results[0]?.nct_id !== sample) {
    console.error(`[embed] SANITY FAILED: expected ${sample}, got ${results[0]?.nct_id}`);
    process.exit(1);
  }
  console.log("[embed] done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
