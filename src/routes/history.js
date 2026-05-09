const express = require('express');
const router = express.Router();
const { getDb } = require('../models/database');
const { v4: uuidv4 } = require('uuid');

// GET /api/history - 获取对话列表
router.get('/', (req, res) => {
  const db = getDb();
  const conversations = db.prepare(
    'SELECT id, title, document_id, created_at, updated_at FROM conversations ORDER BY updated_at DESC'
  ).all();

  res.json({ success: true, data: conversations });
});

// GET /api/history/:id/messages - 获取对话消息
router.get('/:id/messages', (req, res) => {
  const db = getDb();
  const messages = db.prepare(
    'SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC'
  ).all(req.params.id);

  res.json({ success: true, data: messages });
});

// POST /api/history/conversation - 创建新对话
router.post('/conversation', (req, res) => {
  const db = getDb();
  const id = uuidv4();
  const { title, document_id } = req.body;

  db.prepare(
    'INSERT INTO conversations (id, title, document_id) VALUES (?, ?, ?)'
  ).run(id, title || '新对话', document_id || null);

  const conversation = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  res.status(201).json({ success: true, data: conversation });
});

// DELETE /api/history/:id - 删除对话
router.delete('/:id', (req, res) => {
  const db = getDb();
  const result = db.prepare('DELETE FROM conversations WHERE id = ?').run(req.params.id);

  if (result.changes === 0) {
    return res.status(404).json({ success: false, error: { message: '对话不存在' } });
  }

  res.json({ success: true, message: '对话已删除' });
});

module.exports = router;
