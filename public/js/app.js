const API_BASE = '/api';

// ===== API 工具函数 =====
async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`);
  return res.json();
}

async function apiDelete(path) {
  const res = await fetch(`${API_BASE}${path}`, { method: 'DELETE' });
  return res.json();
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function renderMarkdown(text) {
  const html = marked.parse(text, { breaks: true });
  return DOMPurify.sanitize(html);
}

// ===== 文档列表 =====
async function loadDocuments() {
  try {
    const result = await apiGet('/documents');
    if (!result.success) return;
    renderDocumentList(result.data);
  } catch (err) {
    console.error('加载文档列表失败:', err);
  }
}

function renderDocumentList(docs) {
  const container = document.getElementById('document-list');
  if (!docs.length) {
    container.innerHTML = '<p class="empty-hint">暂无文档</p>';
    return;
  }
  container.innerHTML = docs.map(doc => `
    <div class="doc-item" data-id="${doc.id}">
      <div class="doc-item-info">
        <div class="doc-item-name" title="${doc.original_name}">${doc.original_name}</div>
        <div class="doc-item-meta">${formatFileSize(doc.file_size)} · ${doc.chunk_count} 个分块</div>
      </div>
      <button class="btn-delete-doc" title="删除文档">&times;</button>
    </div>
  `).join('');

  // 绑定删除事件
  container.querySelectorAll('.btn-delete-doc').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const item = btn.closest('.doc-item');
      const id = item.dataset.id;
      if (!confirm('确定删除该文档？')) return;
      const result = await apiDelete(`/documents/${id}`);
      if (result.success) {
        loadDocuments();
      } else {
        alert(result.error?.message || '删除失败');
      }
    });
  });
}

// ===== 上传弹窗 =====
const modal = document.getElementById('upload-modal');
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const fileInfo = document.getElementById('file-info');
const fileName = document.getElementById('file-name');
const fileSize = document.getElementById('file-size');
const btnConfirm = document.getElementById('btn-confirm-upload');
const progressBar = document.getElementById('upload-progress');
const progressFill = progressBar.querySelector('.progress-fill');
const uploadMessage = document.getElementById('upload-message');

let selectedFile = null;

function openModal() {
  modal.classList.remove('hidden');
  resetUploadState();
}

function closeModal() {
  modal.classList.add('hidden');
  resetUploadState();
}

function resetUploadState() {
  selectedFile = null;
  fileInput.value = '';
  fileInfo.classList.add('hidden');
  dropZone.classList.remove('hidden');
  btnConfirm.disabled = true;
  progressBar.classList.add('hidden');
  progressFill.style.width = '0';
  uploadMessage.textContent = '';
  uploadMessage.className = 'upload-message';
  btnConfirm.textContent = '上传';
}

function selectFile(file) {
  if (!file) return;
  const ext = '.' + file.name.split('.').pop().toLowerCase();
  if (!['.pdf', '.txt'].includes(ext)) {
    uploadMessage.textContent = '仅支持 PDF / TXT 文件';
    uploadMessage.className = 'upload-message error';
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    uploadMessage.textContent = '文件大小不能超过 20MB';
    uploadMessage.className = 'upload-message error';
    return;
  }
  selectedFile = file;
  fileName.textContent = file.name;
  fileSize.textContent = formatFileSize(file.size);
  dropZone.classList.add('hidden');
  fileInfo.classList.remove('hidden');
  btnConfirm.disabled = false;
  uploadMessage.textContent = '';
}

async function doUpload() {
  if (!selectedFile) return;
  btnConfirm.disabled = true;
  btnConfirm.textContent = '上传中...';
  progressBar.classList.remove('hidden');
  progressFill.style.width = '30%';

  const formData = new FormData();
  formData.append('file', selectedFile);

  try {
    progressFill.style.width = '60%';
    const res = await fetch(`${API_BASE}/documents/upload`, {
      method: 'POST',
      body: formData,
    });
    progressFill.style.width = '100%';
    const result = await res.json();

    if (result.success) {
      uploadMessage.textContent = `上传成功！已生成 ${result.data.chunk_count} 个文本分块`;
      uploadMessage.className = 'upload-message success';
      loadDocuments();
      setTimeout(closeModal, 1500);
    } else {
      throw new Error(result.error?.message || '上传失败');
    }
  } catch (err) {
    uploadMessage.textContent = err.message;
    uploadMessage.className = 'upload-message error';
    btnConfirm.disabled = false;
    btnConfirm.textContent = '上传';
    progressBar.classList.add('hidden');
  }
}

// ===== 聊天状态 =====
let currentConversationId = null;
let isStreaming = false;
let currentMode = 'normal'; // 默认普通问答模式
let lastQuestion = '';
let lastDocumentId = '';

// ===== 视图切换 =====
function showView(viewId) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(viewId).classList.add('active');
}

// ===== 新建对话 =====
function startNewChat() {
  currentConversationId = null;
  lastQuestion = '';
  lastDocumentId = '';
  document.getElementById('chat-messages').innerHTML = '';
  document.getElementById('chat-title').textContent = '新对话';
  document.getElementById('chat-input').value = '';
  document.getElementById('btn-send').disabled = true;
  showView('view-chat');
  updateDocSelector();
  loadHistory();
}

// ===== 文档选择器 =====
async function updateDocSelector() {
  try {
    const result = await apiGet('/documents');
    if (!result.success) return;
    const selector = document.getElementById('doc-selector');
    selector.innerHTML = '<option value="">全部文档</option>';
    result.data.forEach(doc => {
      selector.innerHTML += `<option value="${doc.id}">${doc.original_name}</option>`;
    });
  } catch (err) {
    console.error('加载文档列表失败:', err);
  }
}

// ===== 渲染消息 =====
function renderMessage(role, content, sources = null) {
  const container = document.getElementById('chat-messages');
  const group = document.createElement('div');
  group.className = `msg-group msg-group-${role}`;

  const bubble = document.createElement('div');
  bubble.className = `msg-bubble msg-${role}`;
  if (role === 'assistant' && content) {
    bubble.innerHTML = renderMarkdown(content);
  } else {
    bubble.textContent = content;
  }
  group.appendChild(bubble);

  // AI 消息添加操作按钮
  if (role === 'assistant') {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    actions.innerHTML = `
      <button class="msg-action-btn btn-copy" title="复制">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      </button>
    `;
    actions.querySelector('.btn-copy').addEventListener('click', () => copyMessage(bubble, actions.querySelector('.btn-copy')));
    group.appendChild(actions);
  }

  if (sources && sources.length > 0) {
    const sourcesDiv = document.createElement('div');
    sourcesDiv.className = 'msg-sources';
    sourcesDiv.innerHTML = `
      <div class="msg-sources-title">引用来源</div>
      ${sources.map(s => `
        <div class="source-group">
          <div class="source-header" onclick="this.parentElement.classList.toggle('open')">
            <span class="msg-source-icon">&#128196;</span>
            <span class="source-name">${s.documentName}</span>
            <span class="source-count">${s.chunkCount} 个分块</span>
            <span class="source-arrow">&#9654;</span>
          </div>
          ${s.snippets && s.snippets.length > 0 ? `
          <div class="source-snippets">
            ${s.snippets.map(snippet => `
              <div class="source-snippet">${snippet}</div>
            `).join('')}
          </div>
          ` : ''}
        </div>
      `).join('')}
    `;
    group.appendChild(sourcesDiv);
  }

  container.appendChild(group);
  container.scrollTop = container.scrollHeight;
  return bubble;
}

// 复制消息内容
async function copyMessage(bubble, btn) {
  try {
    await navigator.clipboard.writeText(bubble.textContent);
    btn.classList.add('copied');
    btn.title = '已复制';
    setTimeout(() => {
      btn.classList.remove('copied');
      btn.title = '复制';
    }, 2000);
  } catch {
    // fallback
    const ta = document.createElement('textarea');
    ta.value = bubble.textContent;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    btn.classList.add('copied');
    btn.title = '已复制';
    setTimeout(() => {
      btn.classList.remove('copied');
      btn.title = '复制';
    }, 2000);
  }
}

// 重新生成回答
async function regenerateAnswer() {
  if (isStreaming || !lastQuestion) return;

  // 删除最后一条 AI 消息
  const container = document.getElementById('chat-messages');
  const groups = container.querySelectorAll('.msg-group-assistant');
  if (groups.length > 0) {
    groups[groups.length - 1].remove();
  }

  // 移除旧的重新生成按钮
  const oldBtn = document.getElementById('btn-regenerate');
  if (oldBtn) oldBtn.remove();

  isStreaming = true;
  document.getElementById('btn-send').disabled = true;
  renderTypingIndicator();

  try {
    const response = await fetch(`${API_BASE}/qa/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: lastQuestion,
        document_id: lastDocumentId || undefined,
        conversation_id: currentConversationId || undefined,
        mode: currentMode,
      }),
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let aiBubble = null;
    let fullAnswer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop();

      for (const event of events) {
        const lines = event.split('\n');
        let eventType = '';
        let eventData = '';

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7);
          } else if (line.startsWith('data: ')) {
            eventData = line.slice(6);
          }
        }

        if (eventType === 'sources') {
          removeTypingIndicator();
          const { sources } = JSON.parse(eventData);
          aiBubble = renderMessage('assistant', '', sources);
        } else if (eventType === 'token') {
          if (!aiBubble) {
            removeTypingIndicator();
            aiBubble = renderMessage('assistant', '');
          }
          const { content } = JSON.parse(eventData);
          fullAnswer += content;
          aiBubble.innerHTML = renderMarkdown(fullAnswer);
          document.getElementById('chat-messages').scrollTop = document.getElementById('chat-messages').scrollHeight;
        } else if (eventType === 'done') {
          const { conversation_id } = JSON.parse(eventData);
          currentConversationId = conversation_id;
          addRegenerateButton();
          loadHistory();
        } else if (eventType === 'error') {
          removeTypingIndicator();
          const { message } = JSON.parse(eventData);
          renderMessage('assistant', `错误: ${message}`);
        }
      }
    }
  } catch (err) {
    removeTypingIndicator();
    renderMessage('assistant', `请求失败: ${err.message}`);
  } finally {
    isStreaming = false;
    document.getElementById('btn-send').disabled = false;
  }
}

// 添加重新生成按钮
function addRegenerateButton() {
  const container = document.getElementById('chat-messages');
  // 移除旧的
  const oldBtn = document.getElementById('btn-regenerate');
  if (oldBtn) oldBtn.remove();

  const wrapper = document.createElement('div');
  wrapper.id = 'btn-regenerate';
  wrapper.className = 'regenerate-wrapper';
  wrapper.innerHTML = `
    <button class="btn-regenerate" title="重新生成回答">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>
      <span>重新生成</span>
    </button>
  `;
  wrapper.querySelector('.btn-regenerate').addEventListener('click', regenerateAnswer);
  container.appendChild(wrapper);
  container.scrollTop = container.scrollHeight;
}

function renderTypingIndicator() {
  const container = document.getElementById('chat-messages');
  const group = document.createElement('div');
  group.className = 'msg-group msg-group-assistant';
  group.id = 'typing-indicator';
  group.innerHTML = `
    <div class="msg-bubble msg-assistant">
      <div class="typing-indicator">
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
      </div>
    </div>
  `;
  container.appendChild(group);
  container.scrollTop = container.scrollHeight;
}

function removeTypingIndicator() {
  const indicator = document.getElementById('typing-indicator');
  if (indicator) indicator.remove();
}

// ===== 发送消息（SSE 流式） =====
async function sendMessage() {
  const input = document.getElementById('chat-input');
  const question = input.value.trim();
  if (!question || isStreaming) return;

  isStreaming = true;
  input.value = '';
  input.style.height = 'auto';
  document.getElementById('btn-send').disabled = true;
  lastQuestion = question;
  lastDocumentId = document.getElementById('doc-selector').value || '';

  // 移除旧的重新生成按钮
  const oldBtn = document.getElementById('btn-regenerate');
  if (oldBtn) oldBtn.remove();

  renderMessage('user', question);
  renderTypingIndicator();

  try {
    const response = await fetch(`${API_BASE}/qa/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        document_id: document.getElementById('doc-selector').value || undefined,
        conversation_id: currentConversationId || undefined,
        mode: currentMode,
      }),
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let aiBubble = null;
    let fullAnswer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop();

      for (const event of events) {
        const lines = event.split('\n');
        let eventType = '';
        let eventData = '';

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7);
          } else if (line.startsWith('data: ')) {
            eventData = line.slice(6);
          }
        }

        if (eventType === 'sources') {
          removeTypingIndicator();
          const { sources } = JSON.parse(eventData);
          aiBubble = renderMessage('assistant', '', sources);
        } else if (eventType === 'token') {
          if (!aiBubble) {
            removeTypingIndicator();
            aiBubble = renderMessage('assistant', '');
          }
          const { content } = JSON.parse(eventData);
          fullAnswer += content;
          aiBubble.innerHTML = renderMarkdown(fullAnswer);
          document.getElementById('chat-messages').scrollTop = document.getElementById('chat-messages').scrollHeight;
        } else if (eventType === 'done') {
          const { conversation_id } = JSON.parse(eventData);
          currentConversationId = conversation_id;
          addRegenerateButton();
          loadHistory();
        } else if (eventType === 'error') {
          removeTypingIndicator();
          const { message } = JSON.parse(eventData);
          renderMessage('assistant', `错误: ${message}`);
        }
      }
    }
  } catch (err) {
    removeTypingIndicator();
    renderMessage('assistant', `请求失败: ${err.message}`);
  } finally {
    isStreaming = false;
    document.getElementById('btn-send').disabled = false;
  }
}

// ===== 加载对话历史 =====
async function loadHistory() {
  try {
    const result = await apiGet('/history');
    if (!result.success) return;
    const container = document.getElementById('history-list');
    if (!result.data.length) {
      container.innerHTML = '<p class="empty-hint">暂无对话</p>';
      return;
    }
    container.innerHTML = result.data.map(conv => `
      <div class="doc-item" data-id="${conv.id}" onclick="loadConversation('${conv.id}')">
        <div class="doc-item-info">
          <div class="doc-item-name" title="${conv.title}">${conv.title}</div>
        </div>
        <button class="btn-delete-doc" onclick="event.stopPropagation(); deleteConversation('${conv.id}')" title="删除对话">×</button>
      </div>
    `).join('');
  } catch (err) {
    console.error('加载对话历史失败:', err);
  }
}

// ===== 删除对话 =====
async function deleteConversation(conversationId) {
  if (!confirm('确定要删除这个对话吗？')) return;

  try {
    const response = await fetch(`${API_BASE}/history/${conversationId}`, {
      method: 'DELETE',
    });
    const result = await response.json();

    if (result.success) {
      // 如果删除的是当前对话，清空聊天区
      if (currentConversationId === conversationId) {
        currentConversationId = null;
        document.getElementById('chat-messages').innerHTML = '';
        document.getElementById('chat-title').textContent = '新对话';
        showView('view-welcome');
      }
      loadHistory();
    } else {
      alert('删除失败: ' + (result.error?.message || '未知错误'));
    }
  } catch (err) {
    alert('删除失败: ' + err.message);
  }
}

async function loadConversation(conversationId) {
  try {
    const result = await apiGet(`/history/${conversationId}/messages`);
    if (!result.success) return;

    currentConversationId = conversationId;
    const messages = result.data;
    const container = document.getElementById('chat-messages');
    container.innerHTML = '';

    if (messages.length > 0) {
      document.getElementById('chat-title').textContent =
        messages[0].content.length > 20 ? messages[0].content.slice(0, 20) + '...' : messages[0].content;
    }

    messages.forEach(msg => {
      const sources = msg.sources ? JSON.parse(msg.sources) : null;
      renderMessage(msg.role, msg.content, sources);
    });

    showView('view-chat');
  } catch (err) {
    console.error('加载对话失败:', err);
  }
}

// ===== 事件绑定 =====
document.getElementById('btn-upload').addEventListener('click', openModal);
document.getElementById('btn-modal-close').addEventListener('click', closeModal);
document.getElementById('btn-cancel-upload').addEventListener('click', closeModal);
document.querySelector('.modal-overlay').addEventListener('click', closeModal);
btnConfirm.addEventListener('click', doUpload);

dropZone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => selectFile(fileInput.files[0]));
document.getElementById('btn-remove-file').addEventListener('click', resetUploadState);

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (e.dataTransfer.files.length) selectFile(e.dataTransfer.files[0]);
});

document.getElementById('btn-new-chat').addEventListener('click', startNewChat);
document.getElementById('btn-send').addEventListener('click', sendMessage);

// 模式选择
document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentMode = btn.dataset.mode;
  });
});

const chatInput = document.getElementById('chat-input');
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});
chatInput.addEventListener('input', () => {
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
  document.getElementById('btn-send').disabled = !chatInput.value.trim() || isStreaming;
});

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', () => {
  loadDocuments();
  loadHistory();
});
