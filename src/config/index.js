const path = require('path');
const fs = require('fs');

// 手动加载 .env 文件（避免 dotenv 缓存问题）
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf-8');
  envContent.split('\n').forEach(line => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const [key, ...valueParts] = trimmed.split('=');
      const value = valueParts.join('=');
      if (key && value) {
        process.env[key.trim()] = value.trim();
      }
    }
  });
}

module.exports = {
  port: parseInt(process.env.PORT, 10) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',

  db: {
    path: path.resolve(__dirname, '../../', process.env.DB_PATH || './data/app.db'),
  },

  upload: {
    dir: path.resolve(__dirname, '../../uploads'),
    maxSize: 20 * 1024 * 1024, // 20MB
    allowedTypes: ['.pdf', '.txt'],
  },

  // LLM 提供商：openai 或 mimo
  llmProvider: process.env.LLM_PROVIDER || 'openai',

  openai: {
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
    chatModel: process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini',
  },

  mimo: {
    apiKey: process.env.MIMO_API_KEY,
    baseURL: process.env.MIMO_BASE_URL || 'https://token-plan-cn.xiaomimo.com/v1',
    chatModel: process.env.MIMO_CHAT_MODEL || 'MiMo',
  },

  chroma: {
    url: process.env.CHROMA_URL || 'http://localhost:8000',
  },

  rag: {
    chunkSize: 1000,
    chunkOverlap: 200,
    topK: 5,
  },
};
