const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { fork } = require('child_process');

let serverProcess = null;

function waitForServer(url, retries = 30) {
  return new Promise((resolve, reject) => {
    const attempt = (remaining) => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on('error', () => {
          if (remaining <= 0) {
            reject(new Error(`Server did not respond at ${url}`));
          } else {
            setTimeout(() => attempt(remaining - 1), 300);
          }
        });
    };
    attempt(retries);
  });
}

async function startEmbeddedBackend() {
  const serverEntry = path.join(__dirname, '..', 'dist', 'index.js');
  if (!fs.existsSync(serverEntry)) {
    return null;
  }

  const port = process.env.PORT || '5180';
  const dbPath = path.join(app.getPath('userData'), 'kora.db');

  serverProcess = fork(serverEntry, [], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: port,
      KORA_DB_PATH: dbPath,
    },
    stdio: 'pipe',
  });

  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url);
  return url;
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  const devUrl = 'http://localhost:5000';
  const isProdBuild = app.isPackaged || fs.existsSync(path.join(__dirname, '..', 'dist', 'index.js'));

  if (isProdBuild && process.env.KORA_DEV !== '1') {
    try {
      const serverUrl = await startEmbeddedBackend();
      if (serverUrl) {
        await win.loadURL(serverUrl);
        return;
      }
    } catch (err) {
      console.error('Embedded backend failed to start:', err);
    }
  }

  await win.loadURL(devUrl);
  if (!app.isPackaged) {
    win.webContents.openDevTools();
  }
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
});

ipcMain.handle('app-version', () => app.getVersion());
ipcMain.handle('get-app-path', () => app.getPath('userData'));

ipcMain.handle('print-to-pdf', async (event, title) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return { success: false, error: 'No window found' };

  const safeTitle = String(title || 'kora-article').replace(/[\\/:*?"<>|]/g, '_');
  const { filePath } = await dialog.showSaveDialog(win, {
    title: 'Save PDF',
    defaultPath: `${safeTitle}.pdf`,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });

  if (filePath) {
    try {
      const data = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.45, bottom: 0.45, left: 0.45, right: 0.45 },
      });
      fs.writeFileSync(filePath, data);
      return { success: true, filePath };
    } catch (error) {
      console.error('Failed to print PDF:', error);
      return { success: false, error: error.message };
    }
  }
  return { success: false, canceled: true };
});
