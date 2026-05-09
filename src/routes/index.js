const express = require('express');
const router = express.Router();

const healthRoutes = require('./health');
const documentRoutes = require('./documents');
const qaRoutes = require('./qa');
const historyRoutes = require('./history');

router.use('/health', healthRoutes);
router.use('/documents', documentRoutes);
router.use('/qa', qaRoutes);
router.use('/history', historyRoutes);

module.exports = router;
