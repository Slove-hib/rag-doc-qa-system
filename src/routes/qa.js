const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../models/database');
const qaService = require('../services/qaService');
const { AppError } = require('../middleware/errorHandler');

function getOrCreateConversation(conversationId, documentId) {
  const db = getDb();
  if (conversationId) {
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
    if (conv) return conv;
  }
  const id = uuidv4();
  db.prepare(
    'INSERT INTO conversations (id, title, document_id) VALUES (?, ?, ?)'
  ).run(id, '新对话', documentId || null);
  return db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
}

function saveMessage(conversationId, role, content, sources = null) {
  const db = getDb();
  const id = uuidv4();
  db.prepare(
    'INSERT INTO messages (id, conversation_id, role, content, sources) VALUES (?, ?, ?, ?, ?)'
  ).run(id, conversationId, role, content, sources ? JSON.stringify(sources) : null);
  return id;
}

function updateConversationTitle(conversationId, question) {
  const db = getDb();
  const conv = db.prepare('SELECT title FROM conversations WHERE id = ?').get(conversationId);
  if (conv && conv.title === '新对话') {
    const title = question.length > 20 ? question.slice(0, 20) + '...' : question;
    db.prepare('UPDATE conversations SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(title, conversationId);
  } else {
    db.prepare('UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(conversationId);
  }
}

router.post('/ask', async (req, res, next) => {
  try {
    const { question, document_id, conversation_id, mode } = req.body;
    if (!question || !question.trim()) {
      throw new AppError('请输入问题', 400);
    }

    const conv = getOrCreateConversation(conversation_id, document_id);
    saveMessage(conv.id, 'user', question.trim());
    updateConversationTitle(conv.id, question.trim());

    const { answer, sources } = await qaService.ask(question.trim(), document_id || null, mode);
    const messageId = saveMessage(conv.id, 'assistant', answer, sources);

    res.json({
      success: true,
      data: { answer, sources, conversation_id: conv.id, message_id: messageId },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/stream', async (req, res, next) => {
  try {
    const { question, document_id, conversation_id, mode } = req.body;
    if (!question || !question.trim()) {
      throw new AppError('请输入问题', 400);
    }

    const conv = getOrCreateConversation(conversation_id, document_id);
    saveMessage(conv.id, 'user', question.trim());
    updateConversationTitle(conv.id, question.trim());

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    const { stream, answer: mockAnswer, sources, modelInfo } = await qaService.askStream(question.trim(), document_id || null, mode);

    res.write(`event: sources\ndata: ${JSON.stringify({ sources })}\n\n`);

    if (!stream) {
      const words = mockAnswer.split('');
      let fullAnswer = '';
      for (const char of words) {
        fullAnswer += char;
        res.write(`event: token\ndata: ${JSON.stringify({ content: char })}\n\n`);
        await new Promise(r => setTimeout(r, 20));
      }
      const messageId = saveMessage(conv.id, 'assistant', fullAnswer, sources);
      res.write(`event: done\ndata: ${JSON.stringify({ conversation_id: conv.id, message_id: messageId })}\n\n`);
      res.end();
      return;
    }

    let fullAnswer = '';
    try {
      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content || '';
        if (content) {
          fullAnswer += content;
          res.write(`event: token\ndata: ${JSON.stringify({ content })}\n\n`);
        }
      }
    } catch (streamErr) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: '生成回答时出错' })}\n\n`);
      res.end();
      return;
    }

    // 发送模型信息
    res.write(`event: token\ndata: ${JSON.stringify({ content: modelInfo })}\n\n`);

    const messageId = saveMessage(conv.id, 'assistant', fullAnswer + modelInfo, sources);
    res.write(`event: done\ndata: ${JSON.stringify({ conversation_id: conv.id, message_id: messageId })}\n\n`);
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: { message: err.message } });
    } else {
      res.write(`event: error\ndata: ${JSON.stringify({ message: err.message })}\n\n`);
      res.end();
    }
  }
});

module.exports = router;
