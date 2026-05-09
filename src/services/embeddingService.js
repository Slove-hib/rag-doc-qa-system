const OpenAI = require('openai');
const config = require('../config');

let client;

function getClient() {
  if (client) return client;
  client = new OpenAI({
    apiKey: config.openai.apiKey,
    baseURL: config.openai.baseURL,
  });
  return client;
}

function isRealKey() {
  const key = config.openai.apiKey;
  return key && key !== 'your_openai_api_key_here';
}

// Mock embedding：用确定性哈希生成伪向量，维度与 text-embedding-3-small 一致（1536）
function mockEmbed(text) {
  const dim = 1536;
  const vector = new Array(dim).fill(0);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    vector[i % dim] += (code % 100) / 100;
    vector[(i * 7 + 13) % dim] += (code % 50) / 50;
  }
  // 归一化
  const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0)) || 1;
  return vector.map(v => v / norm);
}

async function embedText(text) {
  if (!isRealKey()) {
    return mockEmbed(text);
  }
  const openai = getClient();
  const response = await openai.embeddings.create({
    model: config.openai.embeddingModel,
    input: text,
  });
  return response.data[0].embedding;
}

async function embedBatch(texts) {
  if (!isRealKey()) {
    return texts.map(mockEmbed);
  }
  const openai = getClient();
  const response = await openai.embeddings.create({
    model: config.openai.embeddingModel,
    input: texts,
  });
  return response.data.map(item => item.embedding);
}

module.exports = { embedText, embedBatch };
