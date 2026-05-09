# RAG Doc QA System

基于 RAG（Retrieval-Augmented Generation）的企业级 AI 文档问答系统。

用户上传 PDF/TXT 文档后，系统会解析并分块文本，生成向量并写入 ChromaDB。提问时，系统先检索相关文本片段，再结合大模型生成回答，并保存文档元数据与会话历史。

## 技术栈

- 前端：HTML5、CSS3、原生 JavaScript
- 后端：Node.js、Express
- 数据库：SQLite3（better-sqlite3）
- 向量检索：ChromaDB
- AI 能力：OpenAI API / OpenAI 兼容接口
- 文档处理：Multer、pdf-parse

## 功能

- PDF/TXT 文档上传
- 文本解析、清洗与分块
- Embedding 向量化
- ChromaDB 向量存储与相似度检索
- 基于 RAG 的文档问答
- 流式回答输出
- 文档列表与会话历史管理

## 本地运行

1. 安装依赖

```bash
npm install
```

2. 配置环境变量

```bash
cp .env.example .env
```

按需填写 `.env` 中的 API Key、模型和 ChromaDB 地址。

3. 启动 ChromaDB

```bash
docker compose up -d
```

4. 启动服务

```bash
npm run dev
```

访问：

```text
http://localhost:3000
```

## 目录结构

```text
.
├── public/              # 原生前端页面、样式与交互脚本
├── src/
│   ├── config/          # 项目配置
│   ├── middleware/      # Express 中间件
│   ├── models/          # SQLite 初始化与数据表
│   ├── routes/          # API 路由
│   └── services/        # 文档处理、Embedding、向量库、问答服务
├── uploads/             # 上传文件目录，仅保留 .gitkeep
├── docker-compose.yml   # ChromaDB 服务
├── server.js            # 服务入口
└── package.json
```

## 注意

`.env`、数据库文件、向量库数据、上传文档和本地依赖不会提交到 GitHub。
