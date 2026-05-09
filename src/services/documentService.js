const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { PDFParse } = require('pdf-parse');
const { getDb } = require('../models/database');
const config = require('../config');
const { embedBatch } = require('./embeddingService');
const vectorStore = require('./vectorStore');

async function extractText(filePath, fileType) {
  if (fileType === '.pdf') {
    const buffer = fs.readFileSync(filePath);
    const uint8 = new Uint8Array(buffer);
    const parser = new PDFParse(uint8);
    await parser.load();
    const result = await parser.getText();
    parser.destroy();
    return result.text || result.pages.map(p => p.text).join('\n');
  }
  if (fileType === '.txt') {
    return fs.readFileSync(filePath, 'utf-8');
  }
  throw new Error(`不支持的文件类型: ${fileType}`);
}

// 文本清洗：修复 PDF 解析产生的格式问题
function normalizeText(text) {
  let s = text;

  // 1. 统一换行符
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // 2. 移除页码标记：-- 1 of 35 --、- 1 -、Page 1 等
  s = s.replace(/--\s*\d+\s*(of\s*\d+)?\s*--/g, '');
  s = s.replace(/^[\s]*[-–—]\s*\d+\s*[-–—]\s*$/gm, '');
  s = s.replace(/^[\s]*Page\s+\d+\s*$/gim, '');

  // 3. 移除常见页眉页脚模式（如连续两行都是短文本且含年份/卷号）
  s = s.replace(/^\s*[\w\s]+\s*\n\s*(Vol\.|Volume|No\.|Issue|\d{4})\s*.*$/gm, '');

  // 4. 制表符替换为空格
  s = s.replace(/\t/g, ' ');

  // 5. 修复英文连字符换行：compre-\nhensive → comprehensive
  s = s.replace(/([a-z])- *\n([a-z])/g, '$1$2');

  // 6. 修复英文单词被换行截断（行尾非标点+行首小写字母）
  s = s.replace(/([a-zA-Z0-9,;:])\n([a-z])/g, '$1 $2');

  // 7. 修复中文句子中间的换行
  //    仅当行尾是逗号、顿号、分号、冒号等未结束标点时合并
  s = s.replace(/([，、；：])\n([一-鿿])/g, '$1$2');

  // 8. 修复中文与英文/数字之间的换行（行尾是未结束标点）
  s = s.replace(/([，、；：])\n([a-zA-Z0-9])/g, '$1$2');
  s = s.replace(/([a-zA-Z0-9,;:])\n([一-鿿])/g, '$1 $2');

  // 9. 把连续空行规范化为双换行（段落分隔）
  s = s.replace(/\n{3,}/g, '\n\n');

  // 10. 移除每行首尾多余空格
  s = s.replace(/^ +| +$/gm, '');

  // 11. 合并连续多个空格为一个（但保留换行）
  s = s.replace(/ {2,}/g, ' ');

  // 12. 移除多余空行开头结尾
  s = s.trim();

  return s;
}

// 递归式文本分块：按语义边界切分，保留上下文完整性
function chunkText(text) {
  const { chunkSize, chunkOverlap } = config.rag;
  const cleaned = normalizeText(text);
  if (!cleaned) return [];

  // 分隔符优先级：段落 > 句子 > 逗号/分号 > 空格
  const separators = [
    /\n\n+/,                    // 段落（双换行）
    /[。！？；\n]/,             // 句子结束
    /[，,；;、：:]/,           // 子句分隔
    /\s+/,                      // 空格
  ];

  function recursiveSplit(text, depth = 0) {
    // 如果文本足够短，直接返回
    if (text.length <= chunkSize) {
      return text.trim() ? [text.trim()] : [];
    }

    // 如果已经用完所有分隔符，按字符长度硬切
    if (depth >= separators.length) {
      return hardSplit(text, chunkSize, chunkOverlap);
    }

    const sep = separators[depth];
    const parts = text.split(sep).filter(p => p.trim());

    // 合并小块到 chunkSize
    const chunks = [];
    let current = '';

    for (const part of parts) {
      const candidate = current ? current + getSeparator(depth) + part : part;

      if (candidate.length <= chunkSize) {
        current = candidate;
      } else {
        // 当前块已满
        if (current) {
          chunks.push(current.trim());
        }
        // 如果单个 part 就超过 chunkSize，递归处理
        if (part.length > chunkSize) {
          const subChunks = recursiveSplit(part, depth + 1);
          chunks.push(...subChunks);
          current = '';
        } else {
          current = part;
        }
      }
    }

    // 最后一块
    if (current.trim()) {
      chunks.push(current.trim());
    }

    return chunks;
  }

  // 硬切分：按固定长度切分，保留 overlap
  function hardSplit(text, size, overlap) {
    const chunks = [];
    let start = 0;
    while (start < text.length) {
      const end = Math.min(start + size, text.length);
      const content = text.slice(start, end).trim();
      if (content) {
        chunks.push(content);
      }
      if (end >= text.length) break;
      start += size - overlap;
    }
    return chunks;
  }

  // 获取分隔符的原始字符
  function getSeparator(depth) {
    switch (depth) {
      case 0: return '\n\n';  // 段落
      case 1: return '。';    // 句子
      case 2: return '，';    // 子句
      case 3: return ' ';     // 空格
      default: return '';
    }
  }

  // 第一步：递归切分
  let chunks = recursiveSplit(cleaned);

  // 第二步：添加 overlap 上下文
  if (chunkOverlap > 0 && chunks.length > 1) {
    const overlapped = [chunks[0]];
    for (let i = 1; i < chunks.length; i++) {
      const prev = chunks[i - 1];
      const overlapText = prev.slice(-chunkOverlap);
      // 尝试从完整词/句开始
      const cleanOverlap = findCleanStart(overlapText);
      overlapped.push(cleanOverlap + chunks[i]);
    }
    chunks = overlapped;
  }

  return chunks;
}

// 找到一个干净的起始位置（词/句边界）
function findCleanStart(text) {
  // 尝试从句号、问号、感叹号后开始
  const sentenceStart = text.search(/[。！？]\s*/);
  if (sentenceStart > 0) {
    return text.slice(sentenceStart + 1).trimStart();
  }
  // 尝试从逗号、分号后开始
  const clauseStart = text.search(/[，,；;、]\s*/);
  if (clauseStart > 0) {
    return text.slice(clauseStart + 1).trimStart();
  }
  // 尝试从空格后开始
  const spaceStart = text.indexOf(' ');
  if (spaceStart > 0) {
    return text.slice(spaceStart + 1);
  }
  return text;
}

// 修复中文文件名编码（multer 用 latin1 接收，需转 utf8）
function fixEncoding(name) {
  try {
    const buf = Buffer.from(name, 'latin1');
    const decoded = buf.toString('utf8');
    // 检查是否有替换字符，如果有说明原始就是 utf8
    return decoded.includes('�') ? name : decoded;
  } catch {
    return name;
  }
}

async function processUpload(file) {
  file.originalname = fixEncoding(file.originalname);
  const fileType = path.extname(file.originalname).toLowerCase();
  const docId = uuidv4();
  const storedName = `${docId}${fileType}`;
  const destPath = path.join(config.upload.dir, storedName);

  // 移动文件到 uploads 目录
  fs.renameSync(file.path, destPath);

  // 提取文本
  const text = await extractText(destPath, fileType);
  const chunks = chunkText(text);

  if (chunks.length === 0) {
    throw new Error('文档内容为空，无法处理');
  }

  // 写入 SQLite（状态为 processing）
  const db = getDb();
  const insertDoc = db.prepare(
    'INSERT INTO documents (id, filename, original_name, file_size, file_type, status, chunk_count) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insertChunk = db.prepare(
    'INSERT INTO chunks (id, document_id, chunk_index, content, char_count) VALUES (?, ?, ?, ?, ?)'
  );

  const transaction = db.transaction(() => {
    insertDoc.run(docId, storedName, file.originalname, file.size, fileType, 'processing', chunks.length);
    for (let i = 0; i < chunks.length; i++) {
      insertChunk.run(uuidv4(), docId, i, chunks[i], chunks[i].length);
    }
  });
  transaction();

  // Embedding 向量化
  let vectorCount = 0;
  try {
    const embeddings = await embedBatch(chunks);
    await vectorStore.addChunks(docId, chunks, embeddings);
    vectorCount = embeddings.length;
    // 更新状态为 ready
    db.prepare('UPDATE documents SET status = ? WHERE id = ?').run('ready', docId);
  } catch (err) {
    console.error(`[Embedding] 文档 ${docId} 向量化失败:`, err.message);
    db.prepare('UPDATE documents SET status = ? WHERE id = ?').run('embedding_failed', docId);
  }

  return {
    id: docId,
    original_name: file.originalname,
    file_size: file.size,
    file_type: fileType,
    status: vectorCount > 0 ? 'ready' : 'embedding_failed',
    chunk_count: chunks.length,
    vector_count: vectorCount,
  };
}

async function deleteDocument(id) {
  const db = getDb();
  const doc = db.prepare('SELECT filename FROM documents WHERE id = ?').get(id);
  if (!doc) return false;

  // 删除磁盘文件
  const filePath = path.join(config.upload.dir, doc.filename);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  // 删除 ChromaDB 向量
  try {
    await vectorStore.deleteByDocument(id);
  } catch (err) {
    console.error(`[VectorStore] 删除向量失败:`, err.message);
  }

  // 删除数据库记录（chunks 会 CASCADE 删除）
  db.prepare('DELETE FROM documents WHERE id = ?').run(id);
  return true;
}

module.exports = { processUpload, deleteDocument };
