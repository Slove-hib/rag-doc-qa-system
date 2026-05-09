const app = require('./src/app');
const config = require('./src/config');
const { getDb, closeDb } = require('./src/models/database');

// 初始化数据库
getDb();
console.log('[DB] 数据库已初始化');

const server = app.listen(config.port, () => {
  console.log(`[Server] 运行环境: ${config.nodeEnv}`);
  console.log(`[Server] 监听端口: ${config.port}`);
  console.log(`[Server] 访问地址: http://localhost:${config.port}`);
});

// 优雅退出
process.on('SIGINT', () => {
  console.log('\n[Server] 正在关闭...');
  closeDb();
  server.close(() => {
    console.log('[Server] 已关闭');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  closeDb();
  server.close(() => process.exit(0));
});
