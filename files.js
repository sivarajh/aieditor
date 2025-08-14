/** @satisfies {import('@webcontainer/api').FileSystemTree} */

export const files = {
    'index.js': {
      file: {
        contents: `
import express from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import chokidar from 'chokidar';
import path from 'path';

const app = express();
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const port = 3111;

// Serve static files
app.use(express.static('.'));

// HMR injection script
const hmrScript = \`
<script src="/socket.io/socket.io.js"></script>
<script>
  const socket = io();
  socket.on('hmr-update', (data) => {
    console.log('🔥 Hot reload triggered:', data.type);
    if (data.type === 'full-reload') {
      window.location.reload();
    } else if (data.type === 'css-update') {
      // Reload CSS files
      const links = document.querySelectorAll('link[rel="stylesheet"]');
      links.forEach(link => {
        const href = link.href;
        link.href = href + '?v=' + Date.now();
      });
    }
  });
  
  socket.on('connect', () => {
    console.log('🔌 HMR connected');
  });
</script>
\`;

// Main route with HMR script injection
app.get('/', (req, res) => {
  res.send(\`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>WebContainer App with HMR</title>
      <style>
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          max-width: 800px;
          margin: 0 auto;
          padding: 2rem;
          line-height: 1.6;
        }
        .container {
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          color: white;
          padding: 2rem;
          border-radius: 10px;
          text-align: center;
          margin-bottom: 2rem;
        }
        .status {
          background: #f8f9fa;
          border: 1px solid #dee2e6;
          border-radius: 5px;
          padding: 1rem;
          margin: 1rem 0;
        }
        .hmr-indicator {
          position: fixed;
          top: 10px;
          right: 10px;
          background: #28a745;
          color: white;
          padding: 0.5rem;
          border-radius: 5px;
          font-size: 0.8rem;
        }
      </style>
    </head>
    <body>
      <div class="hmr-indicator">🔥 HMR Active</div>
      <div class="container">
        <h1>🚀 WebContainer App with Hot Module Replacement</h1>
        <p>Edit any file and see changes instantly!</p>
      </div>
      
      <div class="status">
        <h2>📝 Try editing files:</h2>
        <ul>
          <li>Modify this message in <code>index.js</code></li>
          <li>Create new routes</li>
          <li>Add CSS files</li>
          <li>All changes will hot reload automatically!</li>
        </ul>
      </div>
      
      <div class="status">
        <h3>🔧 Server Status</h3>
        <p>Server running on port \${port}</p>
        <p>HMR: ✅ Enabled</p>
        <p>Last updated: \${new Date().toLocaleTimeString()}</p>
      </div>
      
      \${hmrScript}
    </body>
    </html>
  \`);
});

// API route for testing
app.get('/api/status', (req, res) => {
  res.json({
    status: 'running',
    hmr: true,
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// Set up file watching for HMR
const watcher = chokidar.watch('.', {
  ignored: /(^|[\\/\\\\])\\../, // ignore dotfiles
  persistent: true,
  ignoreInitial: true
});

watcher.on('change', (filePath) => {
  console.log(\`📁 File changed: \${filePath}\`);
  
  if (filePath.endsWith('.css')) {
    io.emit('hmr-update', { type: 'css-update', file: filePath });
  } else {
    io.emit('hmr-update', { type: 'full-reload', file: filePath });
  }
});

watcher.on('add', (filePath) => {
  console.log(\`📄 File added: \${filePath}\`);
  io.emit('hmr-update', { type: 'full-reload', file: filePath });
});

watcher.on('unlink', (filePath) => {
  console.log(\`🗑️ File removed: \${filePath}\`);
  io.emit('hmr-update', { type: 'full-reload', file: filePath });
});

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('🔌 Client connected for HMR');
  
  socket.on('disconnect', () => {
    console.log('🔌 Client disconnected from HMR');
  });
});

server.listen(port, () => {
  console.log(\`🚀 Server with HMR running at http://localhost:\${port}\`);
  console.log('🔥 Hot Module Replacement enabled');
});`,
      },
    },
    'package.json': {
      file: {
        contents: `
          {
            "name": "example-app",
            "type": "module",
            "dependencies": {
              "express": "latest",
              "socket.io": "latest",
              "chokidar": "latest",
              "nodemon": "latest"
            },
            "scripts": {
              "start": "nodemon index.js",
              "dev": "nodemon index.js"
            }
          }`,
      },
    },
    'style.css': {
      file: {
        contents: `
/* Example CSS file for HMR testing */
body {
  background-color: #f5f5f5;
  transition: all 0.3s ease;
}

.hmr-test {
  background: linear-gradient(45deg, #ff6b6b, #4ecdc4);
  color: white;
  padding: 1rem;
  border-radius: 8px;
  margin: 1rem 0;
}`,
      },
    },
  };