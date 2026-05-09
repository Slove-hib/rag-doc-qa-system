const express = require('express');
const router = express.Router();
const { getDb } = require('../models/database');
const vectorStore = require('../services/vectorStore');

router.get('/', async (req, res) => {
  let dbStatus = 'ok';
  try {
    const db = getDb();
    db.prepare('SELECT 1').get();
  } catch (e) {
    dbStatus = 'error';
  }

  let chromaStatus = 'ok';
  try {
    const ok = await vectorStore.healthCheck();
    if (!ok) chromaStatus = 'error';
  } catch (e) {
    chromaStatus = 'error';
  }

  res.json({
    success: true,
    data: {
      status: 'running',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      database: dbStatus,
      chromadb: chromaStatus,
    },
  });
});

module.exports = router;
