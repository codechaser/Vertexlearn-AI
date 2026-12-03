import mongoose from 'mongoose';
import { DocumentChunk } from '../models/AI';
import { env } from '../config/env';
import { GEMINI_EMBEDDING_SPACE, embedTexts } from '../services/aiProviders';

const batchSize = 16;
const dryRun = process.argv.includes('--dry-run');

function staleEmbeddingFilter() {
  return {
    $or: [
      { embeddingSpace: { $ne: GEMINI_EMBEDDING_SPACE } },
      { $expr: { $ne: [{ $size: { $ifNull: ['$embedding', []] } }, env.AI_EMBEDDING_DIMENSIONS] } },
    ],
  };
}

async function main() {
  if (!dryRun && !env.GEMINI_API_KEY) throw new Error('Set GEMINI_API_KEY before re-embedding document chunks.');
  await mongoose.connect(env.MONGODB_URI);
  try {
    const total = await DocumentChunk.countDocuments(staleEmbeddingFilter());
    console.log(`Gemini embedding space: ${GEMINI_EMBEDDING_SPACE}`);
    console.log(`Chunks requiring migration: ${total}`);
    if (dryRun || total === 0) return;

    let lastId: mongoose.Types.ObjectId | undefined;
    let migrated = 0;
    while (true) {
      const clauses: Record<string, unknown>[] = [staleEmbeddingFilter()];
      if (lastId) clauses.push({ _id: { $gt: lastId } });
      const batch = await DocumentChunk.find({ $and: clauses })
        .select('_id chunkText embeddingSpace embedding')
        .sort({ _id: 1 })
        .limit(batchSize)
        .lean();
      if (!batch.length) break;

      // Generate the whole batch before changing any records. A quota or API
      // failure therefore leaves this batch on its old, clearly tagged space.
      const vectors = await embedTexts(batch.map(row => row.chunkText), 'RETRIEVAL_DOCUMENT');
      const operations = batch.map((row, index) => ({
        updateOne: {
          filter: { _id: row._id, ...staleEmbeddingFilter() },
          update: { $set: { embedding: vectors[index], embeddingSpace: GEMINI_EMBEDDING_SPACE } },
        },
      }));
      const result = await DocumentChunk.bulkWrite(operations, { ordered: true });
      migrated += result.modifiedCount;
      lastId = batch.at(-1)!._id as mongoose.Types.ObjectId;
      console.log(`Migrated ${migrated} of ${total} stale chunks.`);
    }
    console.log(`Gemini embedding migration finished: ${migrated} chunks updated.`);
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch(error => {
  // Provider errors from aiProviders are already categorized and sanitized.
  const message = error instanceof Error ? error.message : 'Unknown migration failure.';
  console.error(`Gemini embedding migration stopped safely: ${message}`);
  process.exitCode = 1;
});
