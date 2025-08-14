import './style.css';
import { WebContainer } from '@webcontainer/api';
import { files } from './files';
import { Terminal } from 'xterm';
import 'xterm/css/xterm.css';
import { FitAddon } from 'xterm-addon-fit';
import * as monaco from 'monaco-editor';

/** @type {import('@webcontainer/api').WebContainer}  */
let webcontainerInstance;

/** @type {monaco.editor.IStandaloneCodeEditor} */
let editor;

/** @type {Map<string, monaco.editor.ITextModel>} */
const openFiles = new Map();

/** @type {string} */
let currentFile = 'index.js';

window.addEventListener('load', async () => {
  // Configure Monaco Editor language settings
  monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false
  });

  monaco.languages.typescript.javascriptDefaults.setCompilerOptions({
    target: monaco.languages.typescript.ScriptTarget.ES2020,
    allowNonTsExtensions: true,
    moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
    module: monaco.languages.typescript.ModuleKind.ES2015,
    noEmit: true,
    typeRoots: ["node_modules/@types"]
  });

  // Add Express.js type definitions for better autocomplete
  monaco.languages.typescript.javascriptDefaults.addExtraLib(`
    declare module 'express' {
      interface Request {}
      interface Response {
        send(body?: any): Response;
        json(obj: any): Response;
        status(code: number): Response;
      }
      interface Application {
        get(path: string, handler: (req: Request, res: Response) => void): void;
        post(path: string, handler: (req: Request, res: Response) => void): void;
        listen(port: number, callback?: () => void): void;
      }
      function express(): Application;
      export = express;
    }
  `, 'file:///node_modules/@types/express/index.d.ts');

  // Initialize Monaco Editor
  editor = monaco.editor.create(document.getElementById('editor'), {
    value: files['index.js'].file.contents,
    language: 'javascript',
    theme: 'vs-dark',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 14,
    lineNumbers: 'on',
    roundedSelection: false,
    scrollBeyondLastLine: false,
    readOnly: false,
    cursorStyle: 'line',
    wordWrap: 'on',
    // Enhanced editor features
    suggestOnTriggerCharacters: true,
    acceptSuggestionOnEnter: 'on',
    tabCompletion: 'on',
    wordBasedSuggestions: true,
    // Bracket matching and auto-closing
    matchBrackets: 'always',
    autoClosingBrackets: 'always',
    autoClosingQuotes: 'always',
    // Indentation
    autoIndent: 'full',
    insertSpaces: true,
    tabSize: 2,
    // Code folding
    folding: true,
    foldingStrategy: 'indentation',
    showFoldingControls: 'always'
  });

  // Listen for content changes and save to current file with HMR trigger
  let saveTimeout;
  editor.onDidChangeModelContent(() => {
    const content = editor.getValue();
    if (currentFile) {
      // Debounce saves to avoid too frequent updates
      clearTimeout(saveTimeout);
      saveTimeout = setTimeout(async () => {
        await writeFileContent(currentFile, content);
        // Trigger HMR update notification
        showHMRNotification(`🔥 Hot reloaded: ${currentFile.split('/').pop()}`);
      }, 500); // Wait 500ms after user stops typing
    }
  });

  // Initialize with the default file
  await openFile('/index.js');
  
  // Load the file tree
  await renderFileTree();
  
  // Set up periodic refresh to detect external file changes
  setupFileSystemWatcher();

  const fitAddon = new FitAddon();

  const terminal = new Terminal({
    convertEol: true,
  });
  terminal.loadAddon(fitAddon);
  terminal.open(terminalEl);

  fitAddon.fit();

  // Call only once
  webcontainerInstance = await WebContainer.boot();
  await webcontainerInstance.mount(files);
  
  // Install dependencies for HMR
  console.log('📦 Installing HMR dependencies...');
  const installProcess = await webcontainerInstance.spawn('npm', ['install']);
  
  installProcess.output.pipeTo(
    new WritableStream({
      write(data) {
        console.log(data);
      },
    })
  );
  
  await installProcess.exit;
  console.log('✅ HMR dependencies installed');

  // Start the HMR-enabled server
  console.log('🚀 Starting HMR server...');
  const serverProcess = await webcontainerInstance.spawn('npm', ['start']);
  
  serverProcess.output.pipeTo(
    new WritableStream({
      write(data) {
        console.log(data);
      },
    })
  );

  // Wait for `server-ready` event
  webcontainerInstance.on('server-ready', (port, url) => {
    console.log(`🔥 HMR server ready at ${url}`);
    iframeEl.src = url;
    showHMRNotification('🚀 HMR Server Connected!');
  });

  const shellProcess = await startShell(terminal);
  window.addEventListener('resize', () => {
    fitAddon.fit();
    shellProcess.resize({
      cols: terminal.cols,
      rows: terminal.rows,
    });
  });
});

/**
 * @param {Terminal} terminal
 */
async function startShell(terminal) {
  const shellProcess = await webcontainerInstance.spawn('jsh');
  shellProcess.output.pipeTo(
    new WritableStream({
      write(data) {
        terminal.write(data);
      },
    })
  );

  const input = shellProcess.input.getWriter();
  terminal.onData((data) => {
    input.write(data);
  });

  return shellProcess;
};

/**
 * @param {string} content
 */

// File system operations
async function readFileContent(filePath) {
  try {
    const content = await webcontainerInstance.fs.readFile(filePath, 'utf-8');
    return content;
  } catch (error) {
    console.error(`Error reading file ${filePath}:`, error);
    return '';
  }
}

async function writeFileContent(filePath, content) {
  try {
    await webcontainerInstance.fs.writeFile(filePath, content);
  } catch (error) {
    console.error(`Error writing file ${filePath}:`, error);
  }
}

async function readDirectory(dirPath = '/') {
  try {
    if (!webcontainerInstance) {
      console.error('WebContainer instance not available');
      return [];
    }
    
    console.log(`Reading directory: ${dirPath}`);
    const entries = await webcontainerInstance.fs.readdir(dirPath, { withFileTypes: true });
    console.log(`Successfully read ${entries.length} entries from ${dirPath}`);
    return entries;
  } catch (error) {
    console.error(`Error reading directory ${dirPath}:`, error);
    return [];
  }
}

// Language detection based on file extension
function getLanguageFromExtension(filename) {
  const ext = filename.split('.').pop()?.toLowerCase();
  const languageMap = {
    'js': 'javascript',
    'mjs': 'javascript', 
    'ts': 'typescript',
    'tsx': 'typescript',
    'jsx': 'typescript',
    'json': 'json',
    'html': 'html',
    'htm': 'html',
    'css': 'css',
    'scss': 'scss',
    'sass': 'sass',
    'less': 'less',
    'md': 'markdown',
    'py': 'python',
    'java': 'java',
    'cpp': 'cpp',
    'c': 'c',
    'cs': 'csharp',
    'php': 'php',
    'rb': 'ruby',
    'go': 'go',
    'rs': 'rust',
    'xml': 'xml',
    'yaml': 'yaml',
    'yml': 'yaml',
    'sh': 'shell',
    'bash': 'shell',
    'sql': 'sql',
    'dockerfile': 'dockerfile'
  };
  return languageMap[ext] || 'plaintext';
}

// File management functions
async function openFile(filePath) {
  if (openFiles.has(filePath)) {
    // File already open, just switch to it
    switchToFile(filePath);
    return;
  }

  try {
    const content = await readFileContent(filePath);
    const language = getLanguageFromExtension(filePath);
    
    // Create a new model for this file
    const model = monaco.editor.createModel(content, language);
    openFiles.set(filePath, model);
    
    // Switch to this file
    switchToFile(filePath);
    
    // Update UI
    updateOpenFilesList();
    updateTabs();
    
  } catch (error) {
    console.error(`Error opening file ${filePath}:`, error);
  }
}

function switchToFile(filePath) {
  if (!openFiles.has(filePath)) {
    return;
  }
  
  currentFile = filePath;
  const model = openFiles.get(filePath);
  editor.setModel(model);
  
  // Update active tab
  updateTabs();
}

function closeFile(filePath) {
  if (!openFiles.has(filePath)) {
    return;
  }
  
  const model = openFiles.get(filePath);
  model.dispose();
  openFiles.delete(filePath);
  
  // If this was the current file, switch to another open file
  if (currentFile === filePath) {
    const remainingFiles = Array.from(openFiles.keys());
    if (remainingFiles.length > 0) {
      switchToFile(remainingFiles[0]);
    } else {
      // No files open, create empty model
      const emptyModel = monaco.editor.createModel('', 'plaintext');
      editor.setModel(emptyModel);
      currentFile = '';
    }
  }
  
  updateOpenFilesList();
  updateTabs();
}

// UI update functions
function updateOpenFilesList() {
  const container = document.getElementById('open-files-list');
  if (!container) return;
  
  container.innerHTML = '';
  
  for (const filePath of openFiles.keys()) {
    const item = document.createElement('div');
    item.className = `open-file-item ${filePath === currentFile ? 'active' : ''}`;
    item.innerHTML = `
      <span class="file-name" onclick="switchToFile('${filePath}')">${filePath.split('/').pop()}</span>
      <button class="close-btn" onclick="closeFile('${filePath}')">×</button>
    `;
    container.appendChild(item);
  }
}

function updateTabs() {
  const container = document.getElementById('tabs-container');
  if (!container) return;
  
  container.innerHTML = '';
  
  for (const filePath of openFiles.keys()) {
    const tab = document.createElement('div');
    tab.className = `tab ${filePath === currentFile ? 'active' : ''}`;
    tab.innerHTML = `
      <span class="tab-name" onclick="switchToFile('${filePath}')">${filePath.split('/').pop()}</span>
      <button class="tab-close" onclick="closeFile('${filePath}')">×</button>
    `;
    container.appendChild(tab);
  }
}

async function renderFileTree(dirPath = '/', container = null, level = 0) {
  if (!container) {
    container = document.getElementById('file-tree');
    if (!container) {
      console.error('File tree container not found');
      return;
    }
    container.innerHTML = '';
    console.log('Rendering file tree from root...');
  }
  
  try {
    const entries = await readDirectory(dirPath);
    console.log(`Found ${entries.length} entries in ${dirPath}:`, entries.map(e => e.name));
    
    // Sort entries: directories first, then files
    entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });
    
    for (const entry of entries) {
      const fullPath = dirPath === '/' ? `/${entry.name}` : `${dirPath}/${entry.name}`;
      const item = document.createElement('div');
      item.className = 'file-tree-item';
      item.style.paddingLeft = `${level * 20}px`;
      
      if (entry.isDirectory()) {
        item.innerHTML = `
          <div class="folder-item" onclick="toggleFolder('${fullPath}', this)">
            <span class="folder-icon">📁</span>
            <span class="folder-name">${entry.name}</span>
          </div>
          <div class="folder-contents" style="display: none;"></div>
        `;
      } else {
        const fileIcon = getFileIcon(entry.name);
        item.innerHTML = `
          <div class="file-item" onclick="openFile('${fullPath}')">
            <span class="file-icon">${fileIcon}</span>
            <span class="file-name">${entry.name}</span>
          </div>
        `;
      }
      
      container.appendChild(item);
    }
  } catch (error) {
    console.error(`Error rendering file tree for ${dirPath}:`, error);
  }
}

function getFileIcon(filename) {
  const ext = filename.split('.').pop()?.toLowerCase();
  const iconMap = {
    'js': '📄',
    'mjs': '📄',
    'ts': '📘',
    'tsx': '📘', 
    'jsx': '⚛️',
    'json': '📋',
    'html': '🌐',
    'htm': '🌐',
    'css': '🎨',
    'scss': '🎨',
    'sass': '🎨',
    'less': '🎨',
    'md': '📝',
    'py': '🐍',
    'java': '☕',
    'cpp': '⚡',
    'c': '⚡',
    'cs': '🔷',
    'php': '🐘',
    'rb': '💎',
    'go': '🐹',
    'rs': '🦀',
    'xml': '📄',
    'yaml': '📄',
    'yml': '📄',
    'sh': '🐚',
    'bash': '🐚',
    'sql': '🗃️',
    'dockerfile': '🐳',
    'gitignore': '🚫',
    'package': '📦'
  };
  
  if (filename === 'package.json') return '📦';
  if (filename === '.gitignore') return '🚫';
  if (filename === 'README.md') return '📖';
  
  return iconMap[ext] || '📄';
}

async function toggleFolder(folderPath, element) {
  const contentsDiv = element.parentElement.querySelector('.folder-contents');
  const folderIcon = element.querySelector('.folder-icon');
  
  if (contentsDiv.style.display === 'none') {
    // Expand folder
    contentsDiv.style.display = 'block';
    folderIcon.textContent = '📂';
    
    // Load folder contents if not already loaded
    if (contentsDiv.children.length === 0) {
      const level = (element.parentElement.style.paddingLeft || '0px').replace('px', '') / 20 + 1;
      await renderFileTree(folderPath, contentsDiv, level);
    }
  } else {
    // Collapse folder
    contentsDiv.style.display = 'none';
    folderIcon.textContent = '📁';
  }
}

async function writeIndexJS(content) {
  await webcontainerInstance.fs.writeFile('/index.js', content);
}

document.querySelector('#app').innerHTML = `
  <div class="editor-controls">
    <button id="theme-toggle">🌓 Toggle Theme</button>
    <button id="format-code">✨ Format Code</button>
    <button id="new-file">📄 New File</button>
    <div class="hmr-status">
      <span class="hmr-indicator" id="hmr-indicator">🔥 HMR Ready</span>
    </div>
    <span class="editor-info">Multi-File Editor with HMR</span>
  </div>
  <div class="main-container">
    <div class="sidebar">
      <div class="ai-chat-panel">
        <div class="chat-header">
          <h3>🤖 AI Assistant</h3>
          <button id="clear-chat">🗑️</button>
        </div>
        <div class="chat-messages" id="chat-messages"></div>
        <div class="chat-input-container">
          <textarea id="chat-input" placeholder="Ask AI to generate code, fix bugs, or explain concepts..."></textarea>
          <button id="send-chat">Send</button>
        </div>
      </div>
      <div class="file-explorer">
        <div class="explorer-header">
          <h3>📁 File Explorer</h3>
          <div class="explorer-actions">
            <button id="refresh-files">🔄</button>
            <button id="new-folder">📁+</button>
            <button id="upload-files">📤</button>
          </div>
        </div>
        <div id="file-tree"></div>
      </div>
      <div class="open-files">
        <div class="open-files-header">
          <h4>📂 Open Files</h4>
        </div>
        <div id="open-files-list"></div>
      </div>
    </div>
    <div class="content">
      <div class="content-header">
        <div class="editor-tabs">
          <div id="tabs-container"></div>
        </div>
        <div class="preview-controls">
          <button id="preview-desktop" class="preview-btn active">🖥️ Desktop</button>
          <button id="preview-tablet" class="preview-btn">📱 Tablet</button>
          <button id="preview-mobile" class="preview-btn">📱 Mobile</button>
          <button id="toggle-preview" class="preview-btn">👁️ Toggle</button>
        </div>
      </div>
      <div class="editor-and-preview" id="editor-and-preview">
        <div class="editor-container">
          <div class="editor-toolbar">
            <button id="run-code">▶️ Run</button>
            <button id="install-deps">📦 Install</button>
            <button id="ai-explain">🤖 Explain</button>
            <button id="ai-optimize">⚡ Optimize</button>
          </div>
          <div class="editor" id="editor"></div>
        </div>
        <div class="preview-container" id="preview-container">
          <div class="preview-header">
            <span id="preview-url">Preview</span>
            <button id="open-external">🔗</button>
          </div>
          <iframe src="loading.html" id="preview-iframe"></iframe>
        </div>
      </div>
    </div>
    <div class="bottom-panel">
      <div class="panel-tabs">
        <button class="panel-tab active" data-panel="terminal">💻 Terminal</button>
        <button class="panel-tab" data-panel="console">📋 Console</button>
        <button class="panel-tab" data-panel="network">🌐 Network</button>
        <button class="panel-tab" data-panel="packages">📦 Packages</button>
      </div>
      <div class="panel-content">
        <div class="panel-pane active" id="terminal-pane">
          <div class="terminal" id="terminal"></div>
        </div>
        <div class="panel-pane" id="console-pane">
          <div class="console-output" id="console-output"></div>
        </div>
        <div class="panel-pane" id="network-pane">
          <div class="network-monitor" id="network-monitor">Network requests will appear here...</div>
        </div>
        <div class="panel-pane" id="packages-pane">
          <div class="package-manager">
            <div class="package-search">
              <input type="text" id="package-search" placeholder="Search npm packages...">
              <button id="search-packages">🔍</button>
            </div>
            <div class="package-results" id="package-results"></div>
            <div class="installed-packages" id="installed-packages">
              <h4>Installed Packages</h4>
              <div id="package-list"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <div class="terminal"></div>
`;

/** @type {HTMLIFrameElement | null} */
const iframeEl = document.querySelector('#preview-iframe');

/** @type {HTMLElement | null} */
const terminalEl = document.querySelector('#terminal');

// Theme management
let currentTheme = 'vs-dark';

// Make functions globally accessible
window.openFile = openFile;
window.switchToFile = switchToFile;
window.closeFile = closeFile;
window.toggleFolder = toggleFolder;

// AI Chat System
class AIAssistant {
  constructor() {
    this.chatMessages = document.getElementById('chat-messages');
    this.chatInput = document.getElementById('chat-input');
    this.sendButton = document.getElementById('send-chat');
    this.clearButton = document.getElementById('clear-chat');
    this.setupEventListeners();
  }

  setupEventListeners() {
    this.sendButton?.addEventListener('click', () => this.sendMessage());
    this.chatInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });
    this.clearButton?.addEventListener('click', () => this.clearChat());
  }

  async sendMessage() {
    const message = this.chatInput.value.trim();
    if (!message) return;

    this.addMessage(message, 'user');
    this.chatInput.value = '';

    // Show typing indicator
    const typingId = this.addMessage('🤖 Thinking...', 'ai');

    try {
      const response = await this.generateAIResponse(message);
      this.removeMessage(typingId);
      this.addMessage(response, 'ai');
    } catch (error) {
      this.removeMessage(typingId);
      this.addMessage('Sorry, I encountered an error. Please try again.', 'ai');
    }
  }

  addMessage(content, sender) {
    const messageId = Date.now().toString();
    const messageDiv = document.createElement('div');
    messageDiv.className = `chat-message ${sender}`;
    messageDiv.id = messageId;
    
    if (content.includes('```')) {
      // Handle code blocks
      messageDiv.innerHTML = this.formatCodeBlocks(content);
    } else {
      messageDiv.textContent = content;
    }
    
    this.chatMessages.appendChild(messageDiv);
    this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
    return messageId;
  }

  removeMessage(messageId) {
    const message = document.getElementById(messageId);
    if (message) {
      message.remove();
    }
  }

  formatCodeBlocks(content) {
    return content.replace(/```(\w+)?\n([\s\S]*?)```/g, (match, lang, code) => {
      return `<pre><code class="language-${lang || 'javascript'}">${code.trim()}</code></pre>`;
    });
  }

  async generateAIResponse(message) {
    // Simulate AI response with code generation capabilities
    const responses = {
      'create react component': `Here's a React component for you:

\`\`\`jsx
import React, { useState } from 'react';

const MyComponent = () => {
  const [count, setCount] = useState(0);

  return (
    <div className="component">
      <h2>Counter: {count}</h2>
      <button onClick={() => setCount(count + 1)}>
        Increment
      </button>
    </div>
  );
};

export default MyComponent;
\`\`\``,
      'express server': `Here's a basic Express server:

\`\`\`javascript
import express from 'express';
import cors from 'cors';

const app = express();
const port = 3000;

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({ message: 'Hello World!' });
});

app.get('/api/users', (req, res) => {
  res.json([
    { id: 1, name: 'John Doe' },
    { id: 2, name: 'Jane Smith' }
  ]);
});

app.listen(port, () => {
  console.log(\`Server running at http://localhost:\${port}\`);
});
\`\`\``,
      'css styles': `Here are some modern CSS styles:

\`\`\`css
.container {
  max-width: 1200px;
  margin: 0 auto;
  padding: 20px;
}

.card {
  background: white;
  border-radius: 8px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
  padding: 20px;
  margin-bottom: 20px;
  transition: transform 0.2s ease;
}

.card:hover {
  transform: translateY(-2px);
}

.btn {
  background: #007acc;
  color: white;
  border: none;
  padding: 10px 20px;
  border-radius: 4px;
  cursor: pointer;
  font-weight: 600;
}

.btn:hover {
  background: #005a9e;
}
\`\`\``
    };

    // Simple keyword matching for demo
    const lowerMessage = message.toLowerCase();
    
    for (const [key, response] of Object.entries(responses)) {
      if (lowerMessage.includes(key)) {
        return response;
      }
    }

    // Default responses based on keywords
    if (lowerMessage.includes('debug') || lowerMessage.includes('error')) {
      return `I can help you debug! Please share the error message or describe the issue you're experiencing. Common debugging steps:

1. Check the browser console for errors
2. Verify all imports and exports
3. Check for typos in variable names
4. Ensure all dependencies are installed`;
    }

    if (lowerMessage.includes('optimize') || lowerMessage.includes('performance')) {
      return `Here are some optimization tips:

1. Use React.memo() for components that don't need frequent re-renders
2. Implement code splitting with dynamic imports
3. Optimize images and use modern formats
4. Minimize bundle size by removing unused code
5. Use a CDN for static assets`;
    }

    return `I can help you with:
• Generate code snippets
• Debug issues
• Explain concepts
• Optimize performance
• Create components
• Set up servers

What would you like to work on?`;
  }

  clearChat() {
    this.chatMessages.innerHTML = '';
  }
}

// Package Manager
class PackageManager {
  constructor() {
    this.searchInput = document.getElementById('package-search');
    this.searchButton = document.getElementById('search-packages');
    this.resultsContainer = document.getElementById('package-results');
    this.installedContainer = document.getElementById('package-list');
    this.setupEventListeners();
    this.loadInstalledPackages();
  }

  setupEventListeners() {
    this.searchButton?.addEventListener('click', () => this.searchPackages());
    this.searchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.searchPackages();
      }
    });
  }

  async searchPackages() {
    const query = this.searchInput.value.trim();
    if (!query) return;

    this.resultsContainer.innerHTML = '<div>Searching packages...</div>';

    try {
      const response = await fetch(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=10`);
      const data = await response.json();
      
      this.displaySearchResults(data.objects);
    } catch (error) {
      this.resultsContainer.innerHTML = '<div>Error searching packages. Please try again.</div>';
    }
  }

  displaySearchResults(packages) {
    if (!packages || packages.length === 0) {
      this.resultsContainer.innerHTML = '<div>No packages found.</div>';
      return;
    }

    this.resultsContainer.innerHTML = packages.map(pkg => `
      <div class="package-item">
        <div class="package-info">
          <h4>${pkg.package.name}</h4>
          <p>${pkg.package.description || 'No description available'}</p>
          <small>v${pkg.package.version} • ${pkg.package.publisher?.username || 'Unknown'}</small>
        </div>
        <button class="install-btn" onclick="packageManager.installPackage('${pkg.package.name}')">
          Install
        </button>
      </div>
    `).join('');
  }

  async installPackage(packageName) {
    try {
      console.log(`Installing package: ${packageName}`);
      showHMRNotification(`📦 Installing ${packageName}...`);
      
      const installProcess = await webcontainerInstance.spawn('npm', ['install', packageName]);
      
      installProcess.output.pipeTo(
        new WritableStream({
          write(data) {
            console.log(data);
          },
        })
      );

      await installProcess.exit;
      showHMRNotification(`✅ Installed ${packageName}`);
      this.loadInstalledPackages();
      
    } catch (error) {
      console.error(`Error installing ${packageName}:`, error);
      showHMRNotification(`❌ Failed to install ${packageName}`);
    }
  }

  async loadInstalledPackages() {
    try {
      const packageJson = await webcontainerInstance.fs.readFile('/package.json', 'utf-8');
      const pkg = JSON.parse(packageJson);
      const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
      
      this.installedContainer.innerHTML = Object.entries(dependencies).map(([name, version]) => `
        <div class="package-item">
          <div class="package-info">
            <h4>${name}</h4>
            <small>${version}</small>
          </div>
        </div>
      `).join('');
    } catch (error) {
      this.installedContainer.innerHTML = '<div>No packages installed</div>';
    }
  }
}

// Preview Manager
class PreviewManager {
  constructor() {
    this.previewContainer = document.getElementById('preview-container');
    this.previewIframe = document.getElementById('preview-iframe');
    this.setupEventListeners();
  }

  setupEventListeners() {
    document.getElementById('preview-desktop')?.addEventListener('click', () => this.setPreviewMode('desktop'));
    document.getElementById('preview-tablet')?.addEventListener('click', () => this.setPreviewMode('tablet'));
    document.getElementById('preview-mobile')?.addEventListener('click', () => this.setPreviewMode('mobile'));
    document.getElementById('toggle-preview')?.addEventListener('click', () => this.togglePreview());
  }

  setPreviewMode(mode) {
    // Remove all mode classes
    this.previewContainer.classList.remove('desktop', 'tablet', 'mobile');
    
    // Add the selected mode
    if (mode !== 'desktop') {
      this.previewContainer.classList.add(mode);
    }

    // Update button states
    document.querySelectorAll('.preview-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`preview-${mode}`).classList.add('active');
  }

  togglePreview() {
    const editorAndPreview = document.getElementById('editor-and-preview');
    const isHidden = this.previewContainer.style.display === 'none';
    
    if (isHidden) {
      this.previewContainer.style.display = 'flex';
      editorAndPreview.style.gridTemplateColumns = '1fr 1fr';
    } else {
      this.previewContainer.style.display = 'none';
      editorAndPreview.style.gridTemplateColumns = '1fr';
    }
  }
}

// Panel Manager for bottom tabs
class PanelManager {
  constructor() {
    this.setupEventListeners();
  }

  setupEventListeners() {
    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => this.switchPanel(tab.dataset.panel));
    });
  }

  switchPanel(panelName) {
    // Update tab states
    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.panel === panelName);
    });

    // Update panel visibility
    document.querySelectorAll('.panel-pane').forEach(pane => {
      pane.classList.toggle('active', pane.id === `${panelName}-pane`);
    });
  }
}

// Initialize all bolt.new features
let aiAssistant, packageManager, previewManager, panelManager;

// Add event listeners for controls
document.addEventListener('DOMContentLoaded', () => {
  // Initialize all managers
  aiAssistant = new AIAssistant();
  packageManager = new PackageManager();
  previewManager = new PreviewManager();
  panelManager = new PanelManager();
  
  // Make package manager globally accessible
  window.packageManager = packageManager;

  // Existing controls
  const themeToggle = document.getElementById('theme-toggle');
  const formatButton = document.getElementById('format-code');
  const newFileButton = document.getElementById('new-file');
  const refreshButton = document.getElementById('refresh-files');
  
  // New controls
  const runCodeButton = document.getElementById('run-code');
  const installDepsButton = document.getElementById('install-deps');
  const aiExplainButton = document.getElementById('ai-explain');
  const aiOptimizeButton = document.getElementById('ai-optimize');
  const newFolderButton = document.getElementById('new-folder');

  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      currentTheme = currentTheme === 'vs-dark' ? 'vs' : 'vs-dark';
      monaco.editor.setTheme(currentTheme);
      themeToggle.textContent = currentTheme === 'vs-dark' ? '☀️ Light Theme' : '🌙 Dark Theme';
    });
  }

  if (formatButton) {
    formatButton.addEventListener('click', async () => {
      if (editor) {
        await editor.getAction('editor.action.formatDocument').run();
      }
    });
  }

  if (newFileButton) {
    newFileButton.addEventListener('click', () => {
      showNewFileDialog();
    });
  }

  if (refreshButton) {
    refreshButton.addEventListener('click', async () => {
      await refreshFileTree();
    });
  }

  if (runCodeButton) {
    runCodeButton.addEventListener('click', async () => {
      await runCurrentCode();
    });
  }

  if (installDepsButton) {
    installDepsButton.addEventListener('click', async () => {
      await installDependencies();
    });
  }

  if (aiExplainButton) {
    aiExplainButton.addEventListener('click', () => {
      explainCurrentCode();
    });
  }

  if (aiOptimizeButton) {
    aiOptimizeButton.addEventListener('click', () => {
      optimizeCurrentCode();
    });
  }

  if (newFolderButton) {
    newFolderButton.addEventListener('click', () => {
      createNewFolder();
    });
  }
});

// Enhanced code execution
async function runCurrentCode() {
  if (!currentFile) {
    showHMRNotification('❌ No file selected');
    return;
  }

  showHMRNotification('▶️ Running code...');
  
  try {
    // If it's the main server file, restart the server
    if (currentFile === '/index.js') {
      const serverProcess = await webcontainerInstance.spawn('npm', ['start']);
      showHMRNotification('🚀 Server restarted');
    } else if (currentFile.endsWith('.js')) {
      // Run individual JavaScript files
      const filename = currentFile.split('/').pop();
      const runProcess = await webcontainerInstance.spawn('node', [filename]);
      showHMRNotification(`✅ Executed ${filename}`);
    }
  } catch (error) {
    showHMRNotification('❌ Execution failed');
    console.error('Execution error:', error);
  }
}

// Install dependencies
async function installDependencies() {
  showHMRNotification('📦 Installing dependencies...');
  
  try {
    const installProcess = await webcontainerInstance.spawn('npm', ['install']);
    
    installProcess.output.pipeTo(
      new WritableStream({
        write(data) {
          console.log(data);
        },
      })
    );

    await installProcess.exit;
    showHMRNotification('✅ Dependencies installed');
    packageManager.loadInstalledPackages();
  } catch (error) {
    showHMRNotification('❌ Installation failed');
    console.error('Installation error:', error);
  }
}

// AI-powered code explanation
function explainCurrentCode() {
  if (!editor || !currentFile) {
    showHMRNotification('❌ No code selected');
    return;
  }

  const selectedText = editor.getModel().getValueInRange(editor.getSelection());
  const codeToExplain = selectedText || editor.getValue();
  
  aiAssistant.addMessage(`Please explain this code:\n\n\`\`\`${getLanguageFromExtension(currentFile)}\n${codeToExplain}\n\`\`\``, 'user');
  
  // Generate explanation
  const explanation = generateCodeExplanation(codeToExplain, currentFile);
  aiAssistant.addMessage(explanation, 'ai');
}

// AI-powered code optimization
function optimizeCurrentCode() {
  if (!editor || !currentFile) {
    showHMRNotification('❌ No code selected');
    return;
  }

  const selectedText = editor.getModel().getValueInRange(editor.getSelection());
  const codeToOptimize = selectedText || editor.getValue();
  
  aiAssistant.addMessage(`Please optimize this code:\n\n\`\`\`${getLanguageFromExtension(currentFile)}\n${codeToOptimize}\n\`\`\``, 'user');
  
  // Generate optimization suggestions
  const optimization = generateCodeOptimization(codeToOptimize, currentFile);
  aiAssistant.addMessage(optimization, 'ai');
}

// Generate code explanations
function generateCodeExplanation(code, filePath) {
  const language = getLanguageFromExtension(filePath);
  
  if (language === 'javascript') {
    if (code.includes('express')) {
      return `This is an Express.js server setup:

🔧 **Key Components:**
• \`express()\` - Creates the Express application
• \`app.use()\` - Adds middleware to the request pipeline
• \`app.get()\` - Defines GET route handlers
• \`app.listen()\` - Starts the server on specified port

🚀 **What it does:**
1. Imports Express framework
2. Creates an Express app instance
3. Sets up middleware (CORS, JSON parsing)
4. Defines API routes
5. Starts the server and listens for requests

💡 **Best Practices:**
• Use middleware for common functionality
• Organize routes in separate files for larger apps
• Add error handling middleware
• Use environment variables for configuration`;
    }
    
    if (code.includes('React') || code.includes('useState')) {
      return `This is a React component:

⚛️ **React Concepts:**
• \`useState\` - Hook for managing component state
• \`JSX\` - Syntax extension for writing HTML-like code in JavaScript
• \`props\` - Data passed down from parent components
• \`event handlers\` - Functions that respond to user interactions

🔄 **Component Lifecycle:**
1. Component mounts and initializes state
2. User interactions trigger state updates
3. State changes cause re-renders
4. Component updates the DOM

🎯 **Key Features:**
• State management with hooks
• Event handling for user interactions
• Conditional rendering based on state
• Clean, declarative UI description`;
    }
  }

  return `**Code Analysis:**

This code appears to be written in ${language}. Here's what it does:

📝 **Structure:** The code defines functions, variables, and logic for your application.

🔧 **Functionality:** It implements specific features and handles data processing.

💡 **Suggestions:**
• Add comments to explain complex logic
• Consider breaking large functions into smaller ones
• Use meaningful variable names
• Add error handling where appropriate

Would you like me to explain any specific part in more detail?`;
}

// Generate code optimization suggestions
function generateCodeOptimization(code, filePath) {
  const language = getLanguageFromExtension(filePath);
  
  const optimizations = [
    "🚀 **Performance Optimizations:**",
    "• Use `const` and `let` instead of `var`",
    "• Implement proper error handling with try-catch blocks",
    "• Add input validation for better security",
    "• Use async/await for better promise handling",
    "",
    "📦 **Code Structure:**",
    "• Break large functions into smaller, reusable functions",
    "• Use descriptive variable and function names",
    "• Add JSDoc comments for better documentation",
    "• Implement proper separation of concerns",
    "",
    "🔧 **Best Practices:**",
    "• Use TypeScript for better type safety",
    "• Implement proper logging",
    "• Add unit tests for critical functions",
    "• Use environment variables for configuration"
  ];

  if (language === 'javascript' && code.includes('React')) {
    optimizations.push(
      "",
      "⚛️ **React Optimizations:**",
      "• Use React.memo() for expensive components",
      "• Implement useCallback() for event handlers",
      "• Use useMemo() for expensive calculations",
      "• Avoid inline object/function creation in JSX"
    );
  }

  return optimizations.join('\n');
}

// Create new folder
async function createNewFolder() {
  const folderName = prompt('Enter folder name:');
  if (!folderName || folderName.trim() === '') {
    return;
  }

  const folderPath = folderName.startsWith('/') ? folderName : `/${folderName}`;
  
  try {
    await webcontainerInstance.fs.mkdir(folderPath, { recursive: true });
    showHMRNotification(`📁 Created folder: ${folderName}`);
    await refreshFileTree();
  } catch (error) {
    showHMRNotification(`❌ Failed to create folder: ${folderName}`);
    console.error('Folder creation error:', error);
  }
}

// Create new file function
async function createNewFile(filename) {
  if (!filename || filename.trim() === '') {
    alert('Please enter a valid filename');
    return;
  }

  const filePath = filename.startsWith('/') ? filename : `/${filename}`;
  
  try {
    // Check if file already exists
    try {
      await webcontainerInstance.fs.readFile(filePath);
      alert('File already exists!');
      return;
    } catch (e) {
      // File doesn't exist, which is what we want
    }

    // Create the file with empty content
    await webcontainerInstance.fs.writeFile(filePath, '');
    console.log(`Created new file: ${filePath}`);
    
    // Open the file in the editor
    await openFile(filePath);
    
    // Refresh the file tree to show the new file
    await refreshFileTree();
    
  } catch (error) {
    console.error(`Error creating file ${filePath}:`, error);
    alert(`Failed to create file: ${error.message}`);
  }
}

// Improved file tree refresh function
async function refreshFileTree() {
  console.log('Refreshing file tree...');
  try {
    await renderFileTree();
    console.log('File tree refreshed successfully');
  } catch (error) {
    console.error('Error refreshing file tree:', error);
  }
}

// Filesystem watcher to detect external changes
function setupFileSystemWatcher() {
  console.log('Setting up filesystem watcher...');
  
  // Store current file list for comparison
  let lastFileList = new Set();
  
  // Function to get all files in directory recursively
  async function getAllFiles(dirPath = '/') {
    const files = new Set();
    
    try {
      const entries = await readDirectory(dirPath);
      
      for (const entry of entries) {
        const fullPath = dirPath === '/' ? `/${entry.name}` : `${dirPath}/${entry.name}`;
        
        if (entry.isDirectory()) {
          // Skip node_modules and hidden directories for performance
          if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
            const subFiles = await getAllFiles(fullPath);
            subFiles.forEach(file => files.add(file));
          }
        } else {
          files.add(fullPath);
        }
      }
    } catch (error) {
      console.error(`Error scanning directory ${dirPath}:`, error);
    }
    
    return files;
  }
  
  // Check for file changes every 3 seconds
  setInterval(async () => {
    try {
      const currentFiles = await getAllFiles();
      
      // Check if file list changed
      if (currentFiles.size !== lastFileList.size || 
          ![...currentFiles].every(file => lastFileList.has(file))) {
        
        console.log('File system changes detected, refreshing tree...');
        await refreshFileTree();
        lastFileList = currentFiles;
      }
    } catch (error) {
      console.error('Error in filesystem watcher:', error);
    }
  }, 3000); // Check every 3 seconds
}

// Improved new file dialog
function showNewFileDialog() {
  const filename = prompt('Enter filename (e.g., app.js, style.css, README.md):');
  if (filename && filename.trim() !== '') {
    createNewFile(filename.trim());
  }
}

// HMR notification system
function showHMRNotification(message) {
  const indicator = document.getElementById('hmr-indicator');
  if (indicator) {
    const originalText = indicator.textContent;
    indicator.textContent = message;
    indicator.style.background = '#ff6b6b';
    indicator.style.animation = 'pulse 0.5s ease-in-out';
    
    setTimeout(() => {
      indicator.textContent = originalText;
      indicator.style.background = '#28a745';
      indicator.style.animation = 'none';
    }, 2000);
  }
  console.log(message);
}

// Enhanced file write function with HMR integration
async function writeFileContentWithHMR(filePath, content) {
  try {
    await webcontainerInstance.fs.writeFile(filePath, content);
    
    // The chokidar watcher in the WebContainer will detect this change
    // and trigger the HMR update automatically
    console.log(`📁 File saved with HMR: ${filePath}`);
  } catch (error) {
    console.error(`Error writing file ${filePath}:`, error);
  }
}

// Add manual refresh function that can be called from console
window.refreshFileTree = refreshFileTree;
window.createNewFile = createNewFile;
window.showHMRNotification = showHMRNotification;
