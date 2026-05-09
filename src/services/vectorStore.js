const { ChromaClient } = require('chromadb');
const config = require('../config');

const COLLECTION_NAME = 'document_chunks';
let client;
let collection;

async function getClient() {
  if (client) return client;
  client = new ChromaClient({
    host: new URL(config.chroma.url).hostname,
    port: parseInt(new URL(config.chroma.url).port, 10),
    ssl: false,
  });
  return client;
}

async function getCollection() {
  if (collection) return collection;
  const c = await getClient();
  collection = await c.getOrCreateCollection({
    name: COLLECTION_NAME,
  });
  return collection;
}

async function addChunks(docId, chunks, embeddings) {
  const col = await getCollection();
  const ids = chunks.map((_, i) => `${docId}_chunk_${i}`);
  const metadatas = chunks.map((_, i) => ({
    document_id: docId,
    chunk_index: i,
  }));

  await col.add({
    ids,
    embeddings,
    documents: chunks,
    metadatas,
  });

  return ids;
}

async function query(embedding, nResults, filter) {
  const col = await getCollection();
  const params = {
    queryEmbeddings: [embedding],
    nResults: nResults || config.rag.topK,
  };
  if (filter) {
    params.where = filter;
  }
  const results = await col.query(params);
  return {
    ids: results.ids[0],
    documents: results.documents[0],
    metadatas: results.metadatas[0],
    distances: results.distances[0],
  };
}

async function deleteByDocument(docId) {
  const col = await getCollection();
  await col.delete({
    where: { document_id: docId },
  });
}

async function healthCheck() {
  try {
    const c = await getClient();
    await c.heartbeat();
    return true;
  } catch {
    return false;
  }
}

module.exports = { addChunks, query, deleteByDocument, healthCheck };
