const { app, BrowserWindow, BrowserView, ipcMain, dialog, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const pdfParse = require('pdf-parse');

const dataDir = path.join(app.getPath('documents'), 'TebligatTakip');
const dataFile = path.join(dataDir, 'data.json');
const defaultDownloadDir = path.join(app.getPath('documents'), 'Tebligatlar');

let mainWindow;
let browserView;

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

function sendUpdateStatus(status) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('updates:status', status);
}

autoUpdater.on('checking-for-update', () => sendUpdateStatus({ state: 'checking' }));
autoUpdater.on('update-available', info => sendUpdateStatus({ state: 'available', version: info.version }));
autoUpdater.on('update-not-available', () => sendUpdateStatus({ state: 'not-available' }));
autoUpdater.on('download-progress', progress => sendUpdateStatus({ state: 'downloading', percent: progress.percent }));
autoUpdater.on('update-downloaded', info => sendUpdateStatus({ state: 'downloaded', version: info.version }));
autoUpdater.on('error', error => sendUpdateStatus({ state: 'error', message: error.message }));

function ensureDirectories() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(defaultDownloadDir, { recursive: true });
}

function readData() {
  ensureDirectories();
  if (!fs.existsSync(dataFile)) {
    const salt = crypto.randomBytes(16).toString('hex');
    const initial = {
      appUser: null,
      appSalt: salt,
      taxpayers: [],
      notifications: [],
      settings: { downloadDir: defaultDownloadDir }
    };
    fs.writeFileSync(dataFile, JSON.stringify(initial, null, 2), 'utf8');
  }
  return JSON.parse(fs.readFileSync(dataFile, 'utf8'));
}

function writeData(data) {
  ensureDirectories();
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2), 'utf8');
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 210000, 64, 'sha512').toString('hex');
}

function createWindow() {
  ensureDirectories();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1020,
    minHeight: 680,
    title: 'Tebligat Takip',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

ipcMain.handle('updates:check', async () => {
  if (!app.isPackaged) return { ok: false, error: 'Guncellemeler yalnizca kurulu Windows uygulamasinda kontrol edilebilir.' };
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('updates:download', async () => {
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('updates:install', () => {
  autoUpdater.quitAndInstall();
  return { ok: true };
});

ipcMain.handle('auth:status', () => {
  const data = readData();
  return { configured: Boolean(data.appUser), hasRecovery: Boolean(data.recoveryHash) };
});

ipcMain.handle('auth:setup', (_, { username, password }) => {
  const data = readData();
  if (data.appUser) return { ok: false, error: 'Kullanici zaten tanimli.' };
  if (!String(username || '').trim() || String(password || '').length < 8) {
    return { ok: false, error: 'Kullanici adi girin; sifre en az 8 karakter olmali.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  data.appUser = { username: String(username).trim(), passwordHash: hashPassword(password, salt) };
  data.appSalt = salt;
  const recoveryCode = createRecoveryCode();
  data.recoverySalt = crypto.randomBytes(16).toString('hex');
  data.recoveryHash = hashPassword(normalizeRecoveryCode(recoveryCode), data.recoverySalt);
  writeData(data);
  return { ok: true, recoveryCode };
});

ipcMain.handle('auth:login', (_, { username, password }) => {
  const data = readData();
  if (!data.appUser) return { ok: false, error: 'Once uygulama kullanicisi olusturun.' };
  if (data.appUser.username !== String(username).trim()) return { ok: false, error: 'Kullanici adi veya sifre hatali.' };
  if (data.appUser.passwordHash !== hashPassword(password, data.appSalt)) return { ok: false, error: 'Kullanici adi veya sifre hatali.' };
  if (!data.recoveryHash) {
    const recoveryCode = createRecoveryCode();
    data.recoverySalt = crypto.randomBytes(16).toString('hex');
    data.recoveryHash = hashPassword(normalizeRecoveryCode(recoveryCode), data.recoverySalt);
    writeData(data);
    return { ok: true, recoveryCode };
  }
  return { ok: true };
});

ipcMain.handle('auth:reset', (_, { recoveryCode, newUsername, newPassword }) => {
  const data = readData();
  if (!data.appUser || !data.recoveryHash) {
    return { ok: false, error: 'Bu kurulumda kurtarma kodu ayarlanmamis. Program acikken Ayarlar > Hesap bolumunden kod olusturun.' };
  }
  if (data.recoveryHash !== hashPassword(normalizeRecoveryCode(recoveryCode), data.recoverySalt)) {
    return { ok: false, error: 'Kurtarma kodu hatali.' };
  }
  if (!String(newUsername || '').trim()) return { ok: false, error: 'Yeni kullanici adi bos olamaz.' };
  if (String(newPassword || '').length < 8) {
    return { ok: false, error: 'Yeni sifre en az 8 karakter olmali.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  data.appUser = { username: String(newUsername).trim(), passwordHash: hashPassword(newPassword, salt) };
  data.appSalt = salt;
  const newRecoveryCode = createRecoveryCode();
  data.recoverySalt = crypto.randomBytes(16).toString('hex');
  data.recoveryHash = hashPassword(normalizeRecoveryCode(newRecoveryCode), data.recoverySalt);
  writeData(data);
  return { ok: true, recoveryCode: newRecoveryCode };
});

ipcMain.handle('auth:reset-local', (_, { newUsername, newPassword }) => {
  const data = readData();
  if (data.recoveryHash) {
    return { ok: false, error: 'Kurtarma kodu ayarli. Hesabi sifirlamak icin bu kodu kullanin.' };
  }
  if (!String(newUsername || '').trim()) return { ok: false, error: 'Yeni kullanici adi bos olamaz.' };
  if (String(newPassword || '').length < 8) return { ok: false, error: 'Yeni sifre en az 8 karakter olmali.' };
  const salt = crypto.randomBytes(16).toString('hex');
  data.appUser = { username: String(newUsername).trim(), passwordHash: hashPassword(newPassword, salt) };
  data.appSalt = salt;
  const recoveryCode = createRecoveryCode();
  data.recoverySalt = crypto.randomBytes(16).toString('hex');
  data.recoveryHash = hashPassword(normalizeRecoveryCode(recoveryCode), data.recoverySalt);
  writeData(data);
  return { ok: true, recoveryCode };
});

ipcMain.handle('auth:change', (_, { currentPassword, username, newPassword }) => {
  const data = readData();
  if (!data.appUser || data.appUser.passwordHash !== hashPassword(String(currentPassword || ''), data.appSalt)) {
    return { ok: false, error: 'Mevcut sifre hatali.' };
  }
  if (!String(username || '').trim()) return { ok: false, error: 'Kullanici adi bos olamaz.' };
  if (String(newPassword || '').length < 8) return { ok: false, error: 'Yeni sifre en az 8 karakter olmali.' };
  const salt = crypto.randomBytes(16).toString('hex');
  data.appUser = { username: String(username).trim(), passwordHash: hashPassword(newPassword, salt) };
  data.appSalt = salt;
  writeData(data);
  return { ok: true };
});

ipcMain.handle('auth:recovery:rotate', (_, currentPassword) => {
  const data = readData();
  if (!data.appUser || data.appUser.passwordHash !== hashPassword(String(currentPassword || ''), data.appSalt)) {
    return { ok: false, error: 'Mevcut sifre hatali.' };
  }
  const recoveryCode = createRecoveryCode();
  data.recoverySalt = crypto.randomBytes(16).toString('hex');
  data.recoveryHash = hashPassword(normalizeRecoveryCode(recoveryCode), data.recoverySalt);
  writeData(data);
  return { ok: true, recoveryCode };
});

function createRecoveryCode() {
  return crypto.randomBytes(10).toString('hex').toUpperCase().match(/.{1,5}/g).join('-');
}

function normalizeRecoveryCode(value) {
  return String(value || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
}

ipcMain.handle('data:get', () => {
  const data = readData();
  return {
    taxpayers: data.taxpayers,
    notifications: data.notifications,
    settings: data.settings
  };
});

ipcMain.handle('taxpayer:save', (_, taxpayer) => {
  const data = readData();
  const record = {
    id: taxpayer.id || crypto.randomUUID(),
    title: String(taxpayer.title || '').trim(),
    taxNo: String(taxpayer.taxNo || '').trim(),
    name: String(taxpayer.name || '').trim(),
    notes: String(taxpayer.notes || '').trim(),
    updatedAt: new Date().toISOString()
  };
  if (!record.title || !record.taxNo) return { ok: false, error: 'Unvan ve vergi kimlik numarasi zorunludur.' };
  const index = data.taxpayers.findIndex((item) => item.id === record.id);
  if (index >= 0) data.taxpayers[index] = record;
  else data.taxpayers.push(record);
  writeData(data);
  return { ok: true, record };
});

ipcMain.handle('taxpayer:delete', (_, id) => {
  const data = readData();
  data.taxpayers = data.taxpayers.filter((item) => item.id !== id);
  writeData(data);
  return { ok: true };
});

ipcMain.handle('settings:choose-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled) return null;
  const data = readData();
  data.settings.downloadDir = result.filePaths[0];
  writeData(data);
  return result.filePaths[0];
});

ipcMain.handle('browser:open', () => {
  if (browserView && !browserView.webContents.isDestroyed()) return { ok: true };
  browserView = new BrowserView({
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  mainWindow.setBrowserView(browserView);
  browserView.setBounds({ x: 308, y: 190, width: 700, height: 400 });
  browserView.webContents.loadURL('https://dijital.gib.gov.tr/portal/login');
  return { ok: true };
});

ipcMain.handle('browser:set-bounds', (_, bounds) => {
  if (!browserView || !bounds) return;
  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every(Number.isFinite) || width < 100 || height < 100) return;
  browserView.setBounds({
    x: Math.max(0, Math.round(x)),
    y: Math.max(0, Math.round(y)),
    width: Math.round(width),
    height: Math.round(height)
  });
});

ipcMain.handle('browser:close', () => {
  if (browserView) {
    mainWindow.removeBrowserView(browserView);
    browserView.webContents.close();
    browserView = null;
  }
  return { ok: true };
});

ipcMain.handle('browser:url', () => browserView ? browserView.webContents.getURL() : '');

ipcMain.handle('browser:back', () => {
  if (browserView && browserView.webContents.canGoBack()) browserView.webContents.goBack();
});

ipcMain.handle('browser:forward', () => {
  if (browserView && browserView.webContents.canGoForward()) browserView.webContents.goForward();
});

ipcMain.handle('browser:reload', () => {
  if (browserView) browserView.webContents.reload();
});

ipcMain.handle('taxpayers:import-from-browser', async () => {
  if (!browserView) return { ok: false, error: 'Once Dijital Vergi Dairesi penceresini acin.' };
  const result = await browserView.webContents.executeJavaScript(`
    (async () => {
      const fold = value => (value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/\\s+/g, ' ').trim();
      const visible = el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      let inaccessibleFrameCount = 0;
      const getAllElements = () => {
        const roots = [document];
        const elements = [];
        for (let index = 0; index < roots.length; index++) {
          for (const el of roots[index].querySelectorAll('*')) {
            elements.push(el);
            if (el.shadowRoot) roots.push(el.shadowRoot);
            if (el.tagName === 'IFRAME') {
              try {
                if (el.contentDocument) roots.push(el.contentDocument);
              } catch {
                inaccessibleFrameCount++;
              }
            }
          }
        }
        return elements;
      };
      const actionLabel = el => [
        el.innerText,
        el.textContent,
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.getAttribute('alt'),
        el.getAttribute('data-tooltip'),
        el.value
      ].filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
      const findActions = terms => {
        const elements = getAllElements().filter(visible);
        const matches = el => terms.some(term => fold(actionLabel(el)).includes(term));
        const interactive = elements.filter(el =>
          el.matches('button, a, [role="button"], [onclick], [tabindex], input[type="button"], input[type="submit"], [class*="button"], [class*="btn"]') &&
          matches(el)
        );
        if (interactive.length) return interactive.sort((a, b) => actionLabel(a).length - actionLabel(b).length);
        return elements
          .filter(el => {
            const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
            return text.length > 0 && text.length <= 100 && terms.some(term => fold(text).includes(term));
          })
          .sort((a, b) => (a.innerText || a.textContent || '').length - (b.innerText || b.textContent || '').length);
      };
      const hasIdentifier = text => /\\b\\d{10,11}\\b/.test(text) || /(?:[*xX•●·#]\\s*){3,}\\d{2,4}/.test(text);
      const rowSelector = 'tr, [role="row"], [role="listitem"], li, [class*="MuiDataGrid-row"], [class*="taxpayer"], [class*="mukellef"], [class*="client"]';
      const hasTransitionList = () => findActions(['gecis yap']).some(action => {
        let row = action;
        for (let depth = 0; row && depth < 8; depth++, row = row.parentElement) {
          const text = (row.innerText || row.textContent || '').replace(/\\s+/g, ' ').trim();
          if (text.length <= 700 && hasIdentifier(text) && fold(text).includes('gecis yap')) return true;
        }
        return false;
      });
      const ensureSwitchList = async () => {
        if (hasTransitionList()) return true;
        const switchLabels = ['kullanici degistir', 'kullanici degisikligi', 'mukellef degistir', 'mukellef degisikligi'];
        const switchControl = findActions(switchLabels)[0];
        if (!switchControl) return false;
        switchControl.click();
        await new Promise(resolve => setTimeout(resolve, 1400));
        return hasTransitionList();
      };
      if (!await ensureSwitchList()) {
        return {
          ok: false,
          error: 'Kullanici Degistir listesi acilamadi. GIB sayfasi: ' + location.hostname + location.pathname +
            (document.title ? ' (' + document.title + ')' : '') +
            (inaccessibleFrameCount ? '. Erisilemeyen iframe: ' + inaccessibleFrameCount : '')
        };
      }

      const candidates = [];
      const seen = new Set();
      const taxPattern = /\\b\\d{10,11}\\b/g;
      const maskPattern = /[0-9*xX•●·# \t]{5,}/g;
      const visibleElements = getAllElements().filter(visible);
      const rows = visibleElements.filter(el => el.matches(rowSelector));
      const rowsWithTaxIds = rows.filter(row => {
        const text = row.innerText || row.textContent || '';
        return /\\b\\d{10,11}\\b/.test(text) || /(?:[*xX•●·#]\\s*){3,}\\d{2,4}/.test(text);
      });
      const textSources = rowsWithTaxIds.length
        ? rowsWithTaxIds.sort((a, b) => (a.innerText || a.textContent || '').length - (b.innerText || b.textContent || '').length)
        : visibleElements.filter(el => {
            const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
            const fullIds = text.match(/\\b\\d{10,11}\\b/g) || [];
            const maskedIds = text.match(/(?:[*xX•●·#]\\s*){3,}\\d{2,4}/g) || [];
            return text.length < 350 && fullIds.length + maskedIds.length === 1;
          })
          .sort((a, b) => (a.innerText || a.textContent || '').length - (b.innerText || b.textContent || '').length);
      for (const row of textSources) {
        const text = (row.innerText || row.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!text || text.length > 700) continue;
        const rowMetadata = Array.from(row.querySelectorAll('*')).map(el =>
          [el.value, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-vkn'), el.getAttribute('data-tckn')]
            .filter(Boolean).join(' ')
        ).join(' ');
        const raw = text + ' ' + rowMetadata + ' ' + (row.outerHTML || '').slice(0, 5000);
        const fullTaxNo = [...raw.matchAll(taxPattern)].map(match => match[0])[0] || '';
        const maskedMatch = (text.match(maskPattern) || [])
          .find(value => /[*xX•●·#]/.test(value) && /\\d{2,4}\\s*$/.test(value))
          ?.replace(/\\s+/g, '') || '';
        const taxNo = fullTaxNo || maskedMatch;
        if (!taxNo) continue;
        const taxNoMasked = !fullTaxNo;

        const lines = (row.innerText || row.textContent || '').split(/[\\n\\r|]+/)
          .map(line => line.replace(/\\s+/g, ' ').trim()).filter(Boolean);
        const usefulLines = lines.map(line => {
          let clean = line;
          if (fullTaxNo) clean = clean.replace(fullTaxNo, ' ');
          if (maskedMatch) clean = clean.replace(/(?:[*xX•●·#]\\s*){3,}\\d{2,4}/g, ' ');
          clean = clean
            .replace(/^(?:unvan|mukellef adi|ad soyad|ad soyadi|mukellef|name)\\s*[:：-]?\\s*/i, '')
            .replace(/^(?:vkn|tckn|tc kimlik no|vergi(?: kimlik)? no)\\s*[:：-]?\\s*/i, '')
            .replace(/\\s+/g, ' ').trim();
          const label = fold(clean);
          if (!clean || clean.length < 2 || /^\\d+$/.test(clean)) return '';
          if (/^(gecis yap|sec|seciniz|vkn|tckn|vergi no|vergi kimlik no|ad soyad|unvan|aktif)$/.test(label)) return '';
          if (/^\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}$/.test(clean)) return '';
          return clean;
        }).filter(Boolean);
        const title = usefulLines[0] ||
          text.replace(fullTaxNo, ' ').replace(/(?:[*xX•●·#]\\s*){3,}\\d{2,4}/g, ' ').replace(/(vergi kimlik no|vergi no|tckn|vkn|gecis yap)/ig, ' ').replace(/[|:–—-]+/g, ' ').replace(/\\s+/g, ' ').trim();
        if (!title || fold(title).includes('kullanici degistir')) continue;
        const key = taxNo + '|' + fold(title);
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          title,
          taxNo,
          taxNoMasked,
          name: usefulLines.length > 1 ? usefulLines[1] : '',
          notes: taxNoMasked
            ? 'GIB listesinde VKN/TCKN maskeli gorundugu icin maskeli deger kaydedildi.'
            : 'Dijital Vergi Dairesi kullanici degistirme listesinden aktarildi.'
        });
      }
      const uniqueCandidates = Array.from(new Map(candidates.map(candidate => [
        candidate.taxNo + '|' + fold(candidate.title),
        candidate
      ])).values());
      if (!uniqueCandidates.length) {
        return { ok: false, error: 'Kullanici Degistir penceresi acildi ancak listede VKN/TCKN bilgisi okunamadi. Pencerenin acik oldugunu kontrol edin.' };
      }

      return { ok: true, taxpayers: uniqueCandidates };
    })()
  `);
  if (!result.ok) return result;

  const data = readData();
  let added = 0;
  let updated = 0;
  let transitionsSucceeded = 0;
  const transitionErrors = [];
  const normalizeTitle = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/\s+/g, ' ').trim();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('taxpayers:import-progress', { current: 0, total: result.taxpayers.length });
  }
  for (const [index, candidate] of result.taxpayers.entries()) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('taxpayers:import-progress', {
        current: index + 1,
        total: result.taxpayers.length,
        title: candidate.title
      });
    }
    try {
      const transition = await browserView.webContents.executeJavaScript(`
        (async candidate => {
          const fold = value => (value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/\\s+/g, ' ').trim();
          const visible = el => {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
          };
          let inaccessibleFrameCount = 0;
          const getAllElements = () => {
            const roots = [document];
            const elements = [];
            for (let index = 0; index < roots.length; index++) {
              for (const el of roots[index].querySelectorAll('*')) {
                elements.push(el);
                if (el.shadowRoot) roots.push(el.shadowRoot);
                if (el.tagName === 'IFRAME') {
                  try {
                    if (el.contentDocument) roots.push(el.contentDocument);
                  } catch {
                    inaccessibleFrameCount++;
                  }
                }
              }
            }
            return elements;
          };
          const actionLabel = el => [
            el.innerText,
            el.textContent,
            el.getAttribute('aria-label'),
            el.getAttribute('title'),
            el.getAttribute('alt'),
            el.getAttribute('data-tooltip'),
            el.value
          ].filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
          const findActions = terms => {
            const elements = getAllElements().filter(visible);
            const matches = el => terms.some(term => fold(actionLabel(el)).includes(term));
            const interactive = elements.filter(el =>
              el.matches('button, a, [role="button"], [onclick], [tabindex], input[type="button"], input[type="submit"], [class*="button"], [class*="btn"]') &&
              matches(el)
            );
            if (interactive.length) return interactive.sort((a, b) => actionLabel(a).length - actionLabel(b).length);
            return elements
              .filter(el => {
                const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
                return text.length > 0 && text.length <= 100 && terms.some(term => fold(text).includes(term));
              })
              .sort((a, b) => (a.innerText || a.textContent || '').length - (b.innerText || b.textContent || '').length);
          };
          const hasIdentifier = text => /\\b\\d{10,11}\\b/.test(text) || /(?:[*xX•●·#]\\s*){3,}\\d{2,4}/.test(text);
          const getTransitionButtons = () => findActions(['gecis yap']);
          const hasTransitionList = () => getTransitionButtons().some(button => {
            let row = button;
            for (let depth = 0; row && depth < 8; depth++, row = row.parentElement) {
              const text = (row.innerText || row.textContent || '').replace(/\\s+/g, ' ').trim();
              if (text.length <= 700 && hasIdentifier(text) && fold(text).includes('gecis yap')) return true;
            }
            return false;
          });
          if (!hasTransitionList()) {
            const switchControl = findActions(['kullanici degistir', 'kullanici degisikligi', 'mukellef degistir', 'mukellef degisikligi'])[0];
            if (!switchControl) {
              return {
                ok: false,
                error: 'Kullanici Degistir dugmesi bulunamadi. GIB sayfasi: ' + location.hostname + location.pathname +
                  (document.title ? ' (' + document.title + ')' : '') +
                  (inaccessibleFrameCount ? '. Erisilemeyen iframe: ' + inaccessibleFrameCount : '')
              };
            }
            switchControl.click();
            await new Promise(resolve => setTimeout(resolve, 1400));
            if (!hasTransitionList()) return { ok: false, error: 'Mükellef listesi acilamadi.' };
          }

          const compactTaxNo = String(candidate.taxNo || '').replace(/\\s+/g, '');
          const suffix = (compactTaxNo.match(/\\d{2,4}$/) || [''])[0];
          const target = getTransitionButtons().find(button => {
            let row = button.parentElement;
            for (let depth = 0; row && depth < 8; depth++, row = row.parentElement) {
              const text = (row.innerText || row.textContent || '').replace(/\\s+/g, ' ').trim();
              if (text.length > 700 || !fold(text).includes(fold(candidate.title))) continue;
              const compactText = text.replace(/\\s+/g, '');
              if (compactText.includes(compactTaxNo) || (suffix && compactText.includes(suffix))) return true;
            }
            return false;
          });
          if (!target) return { ok: false, error: 'Eslesen Geçiş Yap dugmesi bulunamadi.' };

          const previousUrl = location.href;
          target.click();
          await new Promise(resolve => setTimeout(resolve, 1500));
          const activeText = document.body ? document.body.innerText || '' : '';
          const visibleTaxNos = activeText.match(/\\b\\d{10,11}\\b/g) || [];
          const fullTaxNo = visibleTaxNos.find(value => suffix && value.endsWith(suffix)) || '';
          return {
            ok: true,
            switched: location.href !== previousUrl || !hasTransitionList(),
            fullTaxNo
          };
        })(${JSON.stringify(candidate)})
      `);
      candidate.switched = Boolean(transition.ok && transition.switched);
      if (transition.fullTaxNo) {
        candidate.taxNo = transition.fullTaxNo;
        candidate.taxNoMasked = false;
        candidate.notes = 'Dijital Vergi Dairesi kullanici degistirme listesinden aktarildi.';
      }
      if (candidate.switched) transitionsSucceeded++;
      else transitionErrors.push(candidate.title + ': ' + (transition.error || 'Geçiş doğrulanamadı.'));
    } catch (error) {
      candidate.switched = false;
      transitionErrors.push(candidate.title + ': ' + error.message);
    }

    const existing = data.taxpayers.find((item) =>
      item.taxNo === candidate.taxNo ||
      (item.taxNoMasked && normalizeTitle(item.title) === normalizeTitle(candidate.title))
    );
    if (existing) {
      existing.title = candidate.title || existing.title;
      existing.taxNo = candidate.taxNo || existing.taxNo;
      existing.name = candidate.name || existing.name;
      existing.taxNoMasked = candidate.taxNoMasked;
      existing.notes = candidate.notes;
      existing.switched = candidate.switched;
      existing.updatedAt = new Date().toISOString();
      updated++;
    } else {
      data.taxpayers.push({
        id: crypto.randomUUID(),
        title: candidate.title,
        taxNo: candidate.taxNo,
        taxNoMasked: candidate.taxNoMasked,
        name: candidate.name,
        notes: candidate.notes,
        switched: candidate.switched,
        updatedAt: new Date().toISOString()
      });
      added++;
    }
    writeData(data);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('taxpayers:import-progress', {
      current: result.taxpayers.length,
      total: result.taxpayers.length,
      complete: true
    });
  }
  return {
    ok: true,
    added,
    updated,
    found: result.taxpayers.length,
    transitionsAttempted: result.taxpayers.length,
    transitionsSucceeded,
    errors: transitionErrors
  };
});

ipcMain.handle('taxpayer:switch-in-browser', async (_, taxpayerId) => {
  if (!browserView) return { ok: false, error: 'Once Dijital Vergi Dairesi penceresini acin.' };
  const taxpayer = readData().taxpayers.find((item) => item.id === taxpayerId);
  if (!taxpayer) return { ok: false, error: 'Mukellef bulunamadi.' };
  const result = await browserView.webContents.executeJavaScript(`
    (async ({ taxNo, title }) => {
      const fold = value => (value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/\\s+/g, ' ').trim();
      const visible = el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const rowSelector = 'tr, [role="row"], [role="listitem"], li, [class*="MuiDataGrid-row"], [class*="taxpayer"], [class*="mukellef"], [class*="client"]';
      const findTargetRow = () => {
        const rows = Array.from(document.querySelectorAll(rowSelector)).filter(visible);
        const normalizedTitle = fold(title);
        const byTaxNo = rows.find(el => taxNo && (el.innerText || el.textContent || '').includes(taxNo));
        if (byTaxNo) return byTaxNo;
        const byTitle = rows.find(el => fold(el.innerText || el.textContent || '').includes(normalizedTitle));
        if (byTitle) return byTitle;
        return Array.from(document.querySelectorAll('body *')).filter(visible)
          .filter(el => {
            const text = el.innerText || el.textContent || '';
            if (text.length > 700 || !fold(text).includes(normalizedTitle)) return false;
            return Array.from(el.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]'))
              .some(action => fold([action.innerText, action.textContent, action.getAttribute('aria-label'), action.getAttribute('title'), action.value].filter(Boolean).join(' ')).includes('gecis yap'));
          })
          .sort((a, b) => (a.innerText || a.textContent || '').length - (b.innerText || b.textContent || '').length)[0] || null;
      };
      let targetRow = findTargetRow();
      if (!targetRow) {
        const controls = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')).filter(visible);
        const switchControl = controls.find(el => {
          const label = fold([el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value].filter(Boolean).join(' '));
          return ['kullanici degistir', 'kullanici degisikligi', 'mukellef degistir', 'mukellef degisikligi'].some(term => label.includes(term));
        });
        if (switchControl) {
          switchControl.click();
          await new Promise(resolve => setTimeout(resolve, 800));
          targetRow = findTargetRow();
        }
      }
      if (!targetRow) {
        return { ok: false, error: 'Kullanici Degistir listesindeki mukellef adi bulunamadi. Once listeyi acip aktarim yapin.' };
      }
      const rowActions = Array.from(targetRow.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')).filter(visible);
      const action = rowActions.find(el => fold([el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value].filter(Boolean).join(' ')).includes('gecis yap')) ||
        rowActions[0] || targetRow;
      action.click();
      await new Promise(resolve => setTimeout(resolve, 1400));
      return { ok: true, switched: true, taxpayer: title };
    })(${JSON.stringify({ taxNo: taxpayer.taxNo, title: taxpayer.title })})
  `);
  return result;
});

ipcMain.handle('pdf:start-download', async (_, { taxpayerId, days = 30 }) => {
  if (!browserView) return { ok: false, error: 'Once Dijital Vergi Dairesi penceresini acin.' };

  const data = readData();
  const taxpayer = data.taxpayers.find((item) => item.id === taxpayerId);
  if (!taxpayer) return { ok: false, error: 'Mukellef secilmedi.' };

  const safeTaxNo = String(taxpayer.taxNo || 'VKN-Gizli')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .trim() || 'VKN-Gizli';
  const downloadDir = path.join(data.settings.downloadDir || defaultDownloadDir, safeTaxNo);
  fs.mkdirSync(downloadDir, { recursive: true });

  const downloads = [];
  const downloadSession = browserView.webContents.session;
  const safeName = `${taxpayer.title || 'Mükellef'}-${taxpayer.taxNo}`
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  let downloadCounter = 0;
  const listener = (_, item) => {
    downloadCounter++;
    const sourceName = item.getFilename();
    const extension = path.extname(sourceName || '.pdf') || '.pdf';
    const baseName = safeName + '-' + String(downloadCounter).padStart(3, '0');
    const savePath = path.join(downloadDir, baseName + extension);
    item.setSavePath(savePath);
  };
  downloadSession.on('will-download', listener);

  try {
    const result = await browserView.webContents.executeJavaScript(`
      (() => {
        const fold = value => (value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/ı/g, 'i').toLowerCase();
        const visible = el => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const elements = Array.from(document.querySelectorAll('a[href], button, [role="button"], [onclick]'));
        const active = elements.find(el => {
          const text = fold(el.innerText || el.textContent || '');
          return visible(el) && text.includes('tebligat') &&
            (el.getAttribute('aria-current') === 'page' || /active|selected|current/i.test(el.className || ''));
        });
        const menu = active ? null : elements.find(el => {
          const text = fold(el.innerText || el.textContent || '');
          return visible(el) && (text.includes('e-tebligat') || text.includes('e tebligat') || text.includes('elektronik tebligat'));
        });
        if (menu) menu.click();
        return { openedMenu: Boolean(menu), url: location.href };
      })()
    `);
    await new Promise((resolve) => setTimeout(resolve, result.openedMenu ? 3500 : 500));
    const pdfResult = await browserView.webContents.executeJavaScript(`
      (async () => {
        const fold = value => (value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/ı/g, 'i').toLowerCase();
        const visible = el => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const cutoff = Date.now() - ${Number(days)} * 24 * 60 * 60 * 1000;
        const rows = Array.from(document.querySelectorAll('tr, [role="row"]')).filter(visible);
        const eligibleRows = rows.filter(row => {
          const text = row.innerText || row.textContent || '';
          const match = text.match(/(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4})/);
          if (!match) return false;
          const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1])).getTime();
          return date >= cutoff && date <= Date.now();
        });
        const candidates = eligibleRows.flatMap(row =>
          Array.from(row.querySelectorAll('a[href], button, [role="button"], [onclick]'))
            .filter(visible)
            .filter(el => {
              const label = fold([el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title')].filter(Boolean).join(' '));
              const href = (el.getAttribute('href') || '').toLowerCase();
              return (label.includes('indir') || href.includes('.pdf')) &&
                !/(goruntule|onizleme|okundu|okunmadi|read)/.test(label);
            })
        );
        let clicked = 0;
        for (const el of candidates.slice(0, 100)) {
          try {
            el.click();
            clicked++;
            await new Promise(resolve => setTimeout(resolve, 250));
          } catch (_) {}
        }
        return { clicked, found: candidates.length, recentRows: eligibleRows.length };
      })()
    `);
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - Number(days));
    const existing = fs.readdirSync(downloadDir).filter((name) => name.toLowerCase().endsWith('.pdf'));

    for (const filename of existing) {
      const filePath = path.join(downloadDir, filename);
      const stat = fs.statSync(filePath);
      if (stat.mtime < cutoff) continue;
      let parsedText = '';
      try {
        const parsed = await pdfParse(fs.readFileSync(filePath));
        parsedText = parsed.text || '';
      } catch (_) {}
      const dateMatches = parsedText.match(/(\d{2}[./-]\d{2}[./-]\d{4})/g) || [];
      const documentMatch = parsedText.match(/(?:belge\s*(?:no|numar[aasi]+)?|tebli[gğ]at\s*(?:no|numar[aasi]+)?)\s*[:/-]*\s*([A-Za-z0-9._/-]+)/i);
      const documentNumber = documentMatch ? documentMatch[1].replace(/[<>:"/\\|?*]/g, '-') : '';
      let finalFilePath = filePath;
      let finalFileName = filename;
      if (documentNumber) {
        const safeTitle = taxpayer.title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').replace(/\s+/g, ' ').trim();
        const safeDocument = documentNumber.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-');
        finalFileName = `${safeTitle}-${safeTaxNo}-${safeDocument}${path.extname(filename) || '.pdf'}`;
        finalFilePath = path.join(downloadDir, finalFileName);
        if (finalFilePath !== filePath && !fs.existsSync(finalFilePath)) fs.renameSync(filePath, finalFilePath);
      }
      const notification = {
        id: crypto.randomUUID(),
        taxpayerId: taxpayer.id,
        taxpayerTitle: taxpayer.title,
        taxpayerTaxNo: taxpayer.taxNo,
        fileName: finalFileName,
        filePath: finalFilePath,
        source: 'Dijital Vergi Dairesi',
        receivedDate: dateMatches[0] ? dateMatches[0].replace(/[.-]/g, '/') : stat.mtime.toISOString().slice(0, 10),
        readDate: null,
        downloadedAt: stat.mtime.toISOString(),
        textPreview: parsedText.slice(0, 800)
      };
      if (!data.notifications.some((item) => item.filePath === filePath)) data.notifications.push(notification);
    }
    writeData(data);
    return {
      ok: true,
      found: existing.length,
      pageMatches: pdfResult.recentRows,
      clickedPdfActions: pdfResult.clicked,
      pdfActionsFound: pdfResult.found
    };
  } finally {
    downloadSession.removeListener('will-download', listener);
  }
});

ipcMain.handle('notification:mark-read', (_, id) => {
  const data = readData();
  const item = data.notifications.find((notification) => notification.id === id);
  if (item) {
    item.readDate = new Date().toISOString();
    writeData(data);
  }
  return { ok: true };
});

ipcMain.handle('notification:delete', (_, id) => {
  const data = readData();
  const item = data.notifications.find((notification) => notification.id === id);
  if (!item) return { ok: false, error: 'Tebligat kaydi bulunamadi.' };
  if (item.filePath) {
    const root = path.resolve(data.settings.downloadDir || defaultDownloadDir);
    const target = path.resolve(item.filePath);
    const relative = path.relative(root, target);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return { ok: false, error: 'Dosya kayit klasoru disinda oldugu icin silinmedi.' };
    }
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
  data.notifications = data.notifications.filter((notification) => notification.id !== id);
  writeData(data);
  return { ok: true };
});

ipcMain.handle('notification:open', (_, filePath) => {
  const { shell } = require('electron');
  if (filePath && fs.existsSync(filePath)) {
    shell.openPath(filePath);
    return { ok: true };
  }
  return { ok: false, error: 'Dosya bulunamadi.' };
});

ipcMain.handle('preview:open', () => {
  const { shell } = require('electron');
  const previewPath = app.isPackaged
    ? path.join(process.resourcesPath, 'preview.html')
    : path.join(__dirname, '..', 'preview.html');
  shell.openPath(previewPath);
  return { ok: true };
});
