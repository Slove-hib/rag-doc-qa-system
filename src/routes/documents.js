const express = require('express');
const multer = require('multer');
const path = require('path');
const router = express.Router();
const { getDb } = require('../models/database');
const config = require('../config');
const documentService = require('../services/documentService');
const { AppError } = require('../middleware/errorHandler');

// Multer 配置：临时存到 uploads 目录
const upload = multer({
  dest: config.upload.dir,
  limits: { fileSize: config.upload.maxSize },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (config.upload.allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new AppError(`不支持的文件类型: ${ext}，仅支持 ${config.upload.allowedTypes.join(', ')}`, 400));
    }
  },
});

// GET /api/documents - 获取文档列表
router.get('/', (req, res) => {
  const db = getDb();
  const documents = db.prepare(
    'SELECT id, filename, original_name, file_size, file_type, status, chunk_count, created_at FROM documents ORDER BY created_at DESC'
  ).all();
  res.json({ success: true, data: documents });
});

// GET /api/documents/:id - 获取单个文档详情
router.get('/:id', (req, res) => {
  const db = getDb();
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) {
    return res.status(404).json({ success: false, error: { message: '文档不存在' } });
  }
  res.json({ success: true, data: doc });
});

// POST /api/documents/upload - 上传文档
router.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new AppError('请选择要上传的文件', 400);
    }
    const result = await documentService.processUpload(req.file);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/documents/:id - 删除文档
router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await documentService.deleteDocument(req.params.id);
    if (!deleted) {
      throw new AppError('文档不存在', 404);
    }
    res.json({ success: true, message: '文档已删除' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
