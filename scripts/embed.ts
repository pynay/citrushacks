import { getDb, getTrialsWithoutEmbeddings, getTrial, insertVector, vectorSearch, countTrials } from "../src/lib/db.js";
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

const BATCH = 100;
const CONCURRENCY = 5;

async function embedOneBatch(nct_ids: string[]): Promise<void> {
  const texts = nct_ids.map(buildEmbedText);
  let attempt = 0;
  while (true) {
    try {
      const embeddings = await embedBatch(texts, { taskType: "RETRIEVAL_DOCUMENT" });
      if (embeddings.length !== nct_ids.length) {
        throw new Error(`expected ${nct_ids.length}, got ${embeddings.length}`);
      }
      for (let i = 0; i < nct_ids.length; i++) insertVector(nct_ids[i], embeddings[i]);
      return;
    } catch (e) {
      const msg = String(e);
      const retryable = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("fetch failed");
      if (!retryable || attempt >= 5) throw e;
      attempt += 1;
      const wait = Math.min(60_000, 2000 * 2 ** attempt);
      console.log(`[embed]   transient error, backoff ${wait / 1000}s (attempt ${attempt})`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

async function pool<T>(items: T[], concurrency: number, worker: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
}

async function main() {
  getDb();
  const pending = getTrialsWithoutEmbeddings();
  console.log(`[embed] ${pending.length} trials need embeddings (of ${countTrials()} total)`);
  if (pending.length === 0) return;

  const estTokens = pending.length * 700;
  const estCost = (estTokens / 1_000_000) * 0.15;
  console.log(`[embed] estimated tokens: ${estTokens.toLocaleString()}, cost ~$${estCost.toFixed(2)}`);

  const batches: string[][] = [];
  for (let i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));

  let done = 0;
  await pool(batches, CONCURRENCY, async (batch) => {
    await embedOneBatch(batch);
    done += batch.length;
    if (done % 500 < BATCH || done === pending.length) {
      console.log(`[embed]   ${done}/${pending.length} embedded`);
    }
  });

  const sample = pending[0];
  const vec = (await embedBatch([buildEmbedText(sample)], { taskType: "RETRIEVAL_DOCUMENT" }))[0];
  const results = vectorSearch(vec, 1);
  console.log(`\n[embed] sanity: searched for ${sample}, got ${results[0]?.nct_id} at distance ${results[0]?.distance.toFixed(6)}`);
  if (results[0]?.nct_id !== sample) {
    console.error(`[embed] SANITY FAILED: expected ${sample}, got ${results[0]?.nct_id}`);
    process.exit(1);
  }
  console.log("[embed] done");
}

main().catch((e) => { console.error(e); process.exit(1); });
