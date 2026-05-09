const OpenAI = require('openai');
const config = require('../config');
const { getDb } = require('../models/database');
const { embedText } = require('./embeddingService');
const vectorStore = require('./vectorStore');
const { buildRagPrompt, MODES } = require('./prompts');

// Chat 客户端（根据 LLM_PROVIDER 选择）
let chatClient;

function getChatClient() {
  if (chatClient) return chatClient;

  const provider = config.llmProvider;

  if (provider === 'mimo') {
    chatClient = new OpenAI({
      apiKey: config.mimo.apiKey,
      baseURL: config.mimo.baseURL,
    });
  } else {
    chatClient = new OpenAI({
      apiKey: config.openai.apiKey,
      baseURL: config.openai.baseURL,
    });
  }

  return chatClient;
}

function getChatModel() {
  return config.llmProvider === 'mimo' ? config.mimo.chatModel : config.openai.chatModel;
}

function isRealKey() {
  if (config.llmProvider === 'mimo') {
    const key = config.mimo.apiKey;
    return key && key.length > 0;
  }
  const key = config.openai.apiKey;
  return key && key !== 'your_openai_api_key_here';
}

function buildSources(chunks) {
  const docMap = new Map();

  for (const chunk of chunks) {
    const docId = chunk.documentId;
    if (!docMap.has(docId)) {
      docMap.set(docId, {
        documentId: docId,
        documentName: chunk.documentName,
        chunkCount: 0,
        snippets: [],
      });
    }
    const entry = docMap.get(docId);
    entry.chunkCount++;
    // 截取前 150 字符作为预览
    const preview = chunk.content.length > 150
      ? chunk.content.slice(0, 150).replace(/\n/g, ' ') + '...'
      : chunk.content.replace(/\n/g, ' ');
    entry.snippets.push(preview);
  }

  return Array.from(docMap.values());
}

function mockAnswer(question, chunks, mode = MODES.normal) {
  if (chunks.length === 0) {
    return `根据已有文档，未找到与"${question}"相关信息。

请确认已上传相关文档，或尝试换个方式提问。

---
当前模型：${getChatModel()}
提供商：${config.llmProvider === 'mimo' ? 'MiMo (小米)' : 'OpenAI'}`;
  }

  const docNames = [...new Set(chunks.map(c => c.documentName))];
  const docList = docNames.join('、');
  let answer = '';

  // 论文总结模式
  if (mode === MODES.summary) {
    answer = `**一句话概括**
该论文主要研究基于 ${docList} 中涉及的技术问题，提出了一种新的解决方案并进行了实验验证。

**研究背景与动机**
该研究针对现有方法在特定场景下的不足展开。现有技术在实际应用中存在一定局限，论文试图从新的角度切入，提出更优的解决思路。

**核心问题与方法**
论文提出了一种改进的技术路线，核心创新在于算法设计和系统架构的优化。方法基于标准协议进行设计，结合了多种技术手段。

**实验与结果**
通过仿真实验验证了方法的有效性，在关键指标上取得了较好的结果，与现有方法相比具有一定优势。

**结论与不足**
论文完成了预期的研究目标，方法具有一定的工程参考价值。但实验场景相对单一，后续可扩展到更多应用场景中验证。

---
当前模型：${getChatModel()}
提供商：${config.llmProvider === 'mimo' ? 'MiMo (小米)' : 'OpenAI'}`;
    return answer;
  }

  // 论文改进建议模式
  if (mode === MODES.improve) {
    answer = `**论文概述**
该论文围绕 ${docList} 中的核心问题展开研究，提出了相应的方法并进行了实验验证。

**优点肯定**
论文的问题定义清晰，技术路线设计合理，实验部分能够验证方法的基本有效性。整体结构完整，逻辑链条清晰。

**改进建议**

研究动机方面，建议进一步论证研究问题的重要性和紧迫性，让读者更清楚地理解研究价值。

方法设计上，可以补充与更多现有方法的对比分析，突出所提方法的差异化优势。

实验验证方面，建议增加消融实验以验证各模块的贡献，同时补充不同参数设置下的性能分析。

**最优先改进**
1. 增加与主流方法的定量对比，用数据说话
2. 补充消融实验，验证核心模块的必要性
3. 讨论方法的适用边界和局限性

---
当前模型：${getChatModel()}
提供商：${config.llmProvider === 'mimo' ? 'MiMo (小米)' : 'OpenAI'}`;
    return answer;
  }

  // 普通问答模式（默认）
  answer = `**结论**
根据文档检索，与"${question}"相关的内容主要来自 ${docList}。

**详细分析**

从检索到的文档片段来看，相关内容涉及以下几个方面：

`;
  const grouped = {};
  chunks.forEach(chunk => {
    if (!grouped[chunk.documentName]) {
      grouped[chunk.documentName] = [];
    }
    grouped[chunk.documentName].push(chunk.content.slice(0, 100));
  });

  Object.entries(grouped).forEach(([doc, contents], idx) => {
    answer += `在${doc}中，相关内容涉及${contents[0].replace(/\n/g, ' ')}等方面`;
    if (contents.length > 1) {
      answer += `，同时还涵盖了${contents[1].replace(/\n/g, ' ')}等内容`;
    }
    answer += '。\n\n';
  });

  answer += `---
当前模型：${getChatModel()}
提供商：${config.llmProvider === 'mimo' ? 'MiMo (小米)' : 'OpenAI'}`;

  return answer;
}

async function retrieve(question, documentId) {
  const questionEmbedding = await embedText(question);
  const filter = documentId ? { document_id: documentId } : undefined;
  const results = await vectorStore.query(questionEmbedding, config.rag.topK, filter);

  // 距离阈值过滤：距离 > 1.65 认为不相关（ChromaDB 余弦距离范围 0-2）
  const DISTANCE_THRESHOLD = 1.65;
  const db = getDb();
  const chunks = [];
  const filteredMetadatas = [];

  for (let i = 0; i < results.documents.length; i++) {
    if (results.distances[i] > DISTANCE_THRESHOLD) continue;

    const docId = results.metadatas[i].document_id;
    const doc = db.prepare('SELECT original_name FROM documents WHERE id = ?').get(docId);
    chunks.push({
      content: results.documents[i],
      documentId: docId,
      documentName: doc ? doc.original_name : '未知文档',
      distance: results.distances[i],
    });
    filteredMetadatas.push(results.metadatas[i]);
  }

  return { chunks, metadatas: filteredMetadatas };
}

async function ask(question, documentId = null, mode = MODES.normal) {
  const { chunks } = await retrieve(question, documentId);
  const sources = buildSources(chunks);

  if (!isRealKey()) {
    return { answer: mockAnswer(question, chunks, mode), sources };
  }

  const { systemPrompt, context } = buildRagPrompt(mode, question, chunks);
  const client = getChatClient();

  const response = await client.chat.completions.create({
    model: getChatModel(),
    messages: [
      { role: 'system', content: systemPrompt + context },
      { role: 'user', content: question },
    ],
    temperature: 0.3,
  });

  const aiAnswer = response.choices[0].message.content;
  const docNote = chunks.length === 0 ? '\n⚠️ 此回答非基于文档，由 AI 模型自行生成' : '';
  const modelInfo = `\n---\n当前模型：${getChatModel()}\n提供商：${config.llmProvider === 'mimo' ? 'MiMo (小米)' : 'OpenAI'}${docNote}`;

  return { answer: aiAnswer + modelInfo, sources };
}

async function askStream(question, documentId = null, mode = MODES.normal) {
  const { chunks } = await retrieve(question, documentId);
  const sources = buildSources(chunks);
  const docNote = chunks.length === 0 ? '\n⚠️ 此回答非基于文档，由 AI 模型自行生成' : '';
  const modelInfo = `\n---\n当前模型：${getChatModel()}\n提供商：${config.llmProvider === 'mimo' ? 'MiMo (小米)' : 'OpenAI'}${docNote}`;

  if (!isRealKey()) {
    const answer = mockAnswer(question, chunks, mode);
    return { stream: null, answer, sources, modelInfo };
  }

  const { systemPrompt, context } = buildRagPrompt(mode, question, chunks);
  const client = getChatClient();

  const stream = await client.chat.completions.create({
    model: getChatModel(),
    messages: [
      { role: 'system', content: systemPrompt + context },
      { role: 'user', content: question },
    ],
    temperature: 0.3,
    stream: true,
  });

  return { stream, sources, modelInfo };
}

module.exports = { ask, askStream, MODES };
