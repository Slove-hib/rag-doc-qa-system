const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
const { errorHandler } = require('./middleware/errorHandler');
const routes = require('./routes');

const app = express();

// 基础中间件
app.use(cors());
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 静态文件
app.use(express.static(path.resolve(__dirname, '../public')));

// API 路由
app.use('/api', routes);

// API 404
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, error: { message: '接口不存在' } });
});

// 前端 SPA 回退（Express 5 不支持 * 通配符，改用 fallback 中间件）
app.use((req, res) => {
  res.sendFile(path.resolve(__dirname, '../public/index.html'));
});

// 错误处理（必须放在最后）
app.use(errorHandler);

module.exports = app;
