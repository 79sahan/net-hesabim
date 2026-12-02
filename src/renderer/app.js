const state = { taxpayers: [], notifications: [], settings: {}, hasRecovery: false };
let browserOpen = false;

const el = (id) => document.getElementById(id);

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('tr-TR');
}

function shortDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('tr-TR');
}

async function refreshData() {
  const data = await window.api.getData();
  state.taxpayers = data.taxpayers || [];
  state.notifications = data.notifications || [];
  state.settings = data.settings || {};
  el('taxpayerCount').textContent = `${state.taxpayers.length} kayit`;
  el('notificationCount').textContent = `${state.notifications.length} kayit`;
  renderTaxpayers();
  renderNotifications();
  renderTaxpayerSelects();
}

function showApp() {
  el('authScreen').classList.add('hidden');
  el('appShell').classList.remove('hidden');
  el('newUsername').value = el('authUsername').value.trim();
  refreshData();
}

async function initAuth() {
  const status = await window.api.authStatus();
  state.hasRecovery = status.hasRecovery;
  el('localRecovery').classList.toggle('hidden', !status.configured || state.hasRecovery);
  el('forgotPassword').classList.toggle('hidden', !status.configured);
  el('authSubtitle').textContent = status.configured ? 'Uygulama girisi' : 'Uygulama kullanicisi olustur';
  el('recoveryStatus').textContent = status.hasRecovery
    ? 'Kurtarma kodu ayarli.'
    : 'Henuz kurtarma kodu yok; giris yaptiktan sonra sifre yenileme ile olusturabilirsiniz.';
}

el('authForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const payload = {
    username: el('authUsername').value,
    password: el('authPassword').value
  };
  const status = await window.api.authStatus();
  const result = status.configured
    ? await window.api.authLogin(payload)
    : await window.api.authSetup(payload);
  if (!result.ok) {
    el('authError').textContent = result.error;
    return;
  }
  if (result.recoveryCode) {
    state.hasRecovery = true;
    el('localRecovery').classList.add('hidden');
    alert(`Kurtarma kodunuz (guvenli bir yere kaydedin):\n\n${result.recoveryCode}\n\nBu kod tekrar gosterilmeyecek.`);
  }
  showApp();
});

function openResetDialog(localReset = false) {
  el('resetForm').reset();
  el('resetError').textContent = '';
  el('resetCodeField').classList.toggle('hidden', localReset);
  el('resetCode').required = !localReset;
  el('resetDescription').textContent = localReset
    ? 'Kurtarma kodu ayarlanmamis eski kurulum icin yerel sifirlama. Bu bilgisayara erisebilen kisiler sifreyi yenileyebilir; mukellef ve tebligat verileri korunur.'
    : 'Kurtarma kodunuzu girerek yeni kullanici adi ve sifre belirleyin.';
  el('resetForm').dataset.localReset = String(localReset);
  el('resetDialog').showModal();
}

el('forgotPassword').addEventListener('click', () => {
  openResetDialog(!state.hasRecovery);
});

el('localRecovery').addEventListener('click', () => openResetDialog(true));
el('cancelReset').addEventListener('click', () => el('resetDialog').close());

el('resetForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const credentials = {
    newUsername: el('resetUsername').value,
    newPassword: el('resetPassword').value
  };
  const result = el('resetForm').dataset.localReset === 'true'
    ? await window.api.authResetLocal(credentials)
    : await window.api.authReset({ ...credentials, recoveryCode: el('resetCode').value });
  if (!result.ok) {
    el('resetError').textContent = result.error;
    return;
  }
  el('resetDialog').close();
  el('authUsername').value = el('resetUsername').value;
  el('authPassword').value = '';
  state.hasRecovery = true;
  el('localRecovery').classList.add('hidden');
  el('authError').textContent = 'Hesap sifirlandi. Kurtarma kodunuz yenilendi.';
  alert(`Yeni kurtarma kodunuz (guvenli bir yere kaydedin):\n\n${result.recoveryCode}`);
});

el('logoutBtn').addEventListener('click', () => {
  browserOpen = false;
  el('appShell').classList.add('hidden');
  el('authScreen').classList.remove('hidden');
  window.api.closeBrowser();
  el('authPassword').value = '';
  el('authError').textContent = '';
});

function showPage(page) {
  if (page !== 'browser') {
    browserOpen = false;
    window.api.closeBrowser();
  }
  if (page === 'browser' && !browserOpen) {
    el('browserPlaceholder').classList.remove('hidden');
    el('browserStatus').textContent = 'Gomulu tarayici kapali';
  }
  document.querySelectorAll('.page').forEach((item) => item.classList.add('hidden'));
  document.querySelectorAll('.nav-item[data-page]').forEach((item) => item.classList.remove('active'));
  const pageElement = el(`${page}Page`);
  if (pageElement) pageElement.classList.remove('hidden');
  const navItem = document.querySelector(`.nav-item[data-page="${page}"]`);
  if (navItem) navItem.classList.add('active');
  const titles = {
    dashboard: 'Ana Sayfa',
    taxpayers: 'Mukellefler',
    notifications: 'Tebligatlar',
    browser: 'Dijital Vergi Dairesi',
    aar: 'AARlar',
    vb: 'Diger Islem Modulleri',
    settings: 'Ayarlar'
  };
  el('pageTitle').textContent = titles[page] || page;
}

document.querySelectorAll('.nav-item[data-page]').forEach((button) => {
  button.addEventListener('click', () => showPage(button.dataset.page));
});

document.querySelectorAll('[data-open-page]').forEach((button) => {
  button.addEventListener('click', () => showPage(button.dataset.openPage));
});

function renderTaxpayers() {
  const search = (el('taxpayerSearch')?.value || '').toLowerCase();
  const rows = state.taxpayers
    .filter((item) => `${item.title} ${item.taxNo} ${item.name}`.toLowerCase().includes(search))
    .map((item) => `
      <tr>
        <td><strong>${escapeHtml(item.title)}</strong></td>
        <td>${escapeHtml(item.taxNo)}</td>
        <td>${escapeHtml(item.name || '-')}</td>
        <td>
          <button class="row-action" data-edit-taxpayer="${item.id}">Duzenle</button>
          <button class="row-action danger" data-delete-taxpayer="${item.id}">Sil</button>
        </td>
      </tr>
    `).join('');
  el('taxpayerRows').innerHTML = rows || '<tr><td colspan="4">Kayit bulunmuyor.</td></tr>';
}

function renderTaxpayerSelects() {
  const options = state.taxpayers.map((item) =>
    `<option value="${item.id}">${escapeHtml(item.title)} - ${escapeHtml(item.taxNo)}</option>`
  ).join('');
  el('taxpayerFilter').innerHTML = '<option value="">Tum mukellefler</option>' + options;
  el('syncTaxpayer').innerHTML = '<option value="">Mukellef secin</option>' + options;
}

function renderNotifications() {
  const filter = el('notificationFilter').value;
  const taxpayerId = el('taxpayerFilter').value;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const rows = state.notifications
    .filter((item) => !taxpayerId || item.taxpayerId === taxpayerId)
    .filter((item) => {
      if (filter === 'unread') return !item.readDate;
      if (filter === '30') {
        const date = new Date(item.downloadedAt || item.receivedDate);
        return !Number.isNaN(date.getTime()) && date >= cutoff;
      }
      return true;
    })
    .sort((a, b) => new Date(b.downloadedAt || 0) - new Date(a.downloadedAt || 0))
    .map((item) => `
      <tr>
        <td><strong>${escapeHtml(item.taxpayerTitle)}</strong><br><small>${escapeHtml(item.taxpayerTaxNo)}</small></td>
        <td>${escapeHtml(item.fileName)}</td>
        <td>${escapeHtml(item.source || '-')}</td>
        <td>${escapeHtml(item.receivedDate || '-')}</td>
        <td>${formatDate(item.downloadedAt)}</td>
        <td>${formatDate(item.readDate)}${item.readDate ? '' : `<br><button class="row-action" data-read-notification="${item.id}">Okundu</button>`}</td>
        <td>
          <button class="row-action" data-open-notification="${encodeURIComponent(item.filePath)}">PDF'yi Gor</button>
        </td>
        <td>
          <button class="row-action danger" data-delete-notification="${item.id}">Sil</button>
        </td>
      </tr>
    `).join('');
  el('notificationRows').innerHTML = rows || '<tr><td colspan="8">Tebligat kaydi bulunmuyor.</td></tr>';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[char]));
}

el('taxpayerSearch').addEventListener('input', renderTaxpayers);
el('notificationFilter').addEventListener('change', renderNotifications);
el('taxpayerFilter').addEventListener('change', renderNotifications);

el('newTaxpayerBtn').addEventListener('click', () => {
  el('taxpayerDialogTitle').textContent = 'Yeni Mukellef';
  el('taxpayerForm').reset();
  el('taxpayerId').value = '';
  el('taxpayerDialog').showModal();
});

el('cancelTaxpayer').addEventListener('click', () => el('taxpayerDialog').close());

el('taxpayerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const payload = {
    id: el('taxpayerId').value || undefined,
    title: el('taxpayerTitle').value,
    taxNo: el('taxpayerTaxNo').value,
    name: el('taxpayerName').value,
    notes: el('taxpayerNotes').value
  };
  const result = await window.api.saveTaxpayer(payload);
  if (!result.ok) {
    alert(result.error);
    return;
  }
  el('taxpayerDialog').close();
  await refreshData();
});

el('taxpayerRows').addEventListener('click', async (event) => {
  const editButton = event.target.closest('[data-edit-taxpayer]');
  const deleteButton = event.target.closest('[data-delete-taxpayer]');
  if (editButton) {
    const taxpayer = state.taxpayers.find((item) => item.id === editButton.dataset.editTaxpayer);
    if (!taxpayer) return;
    el('taxpayerDialogTitle').textContent = 'Mukellefi Duzenle';
    el('taxpayerId').value = taxpayer.id;
    el('taxpayerTitle').value = taxpayer.title;
    el('taxpayerTaxNo').value = taxpayer.taxNo;
    el('taxpayerName').value = taxpayer.name || '';
    el('taxpayerNotes').value = taxpayer.notes || '';
    el('taxpayerDialog').showModal();
  }
  if (deleteButton && confirm('Bu mukellefi silmek istiyor musunuz?')) {
    await window.api.deleteTaxpayer(deleteButton.dataset.deleteTaxpayer);
    await refreshData();
  }
});

el('notificationRows').addEventListener('click', async (event) => {
  const openButton = event.target.closest('[data-open-notification]');
  const readButton = event.target.closest('[data-read-notification]');
  const deleteButton = event.target.closest('[data-delete-notification]');
  if (openButton) await window.api.openNotification(decodeURIComponent(openButton.dataset.openNotification));
  if (readButton) {
    await window.api.markRead(readButton.dataset.readNotification);
    await refreshData();
  }
  if (deleteButton && confirm('Tebligat kaydi ve bilgisayardaki PDF dosyasi silinsin mi?')) {
    const result = await window.api.deleteNotification(deleteButton.dataset.deleteNotification);
    if (!result.ok) {
      alert(result.error);
      return;
    }
    await refreshData();
  }
});

el('accountForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const result = await window.api.authChange({
    currentPassword: el('currentPassword').value,
    username: el('newUsername').value,
    newPassword: el('newPassword').value
  });
  el('settingsMessage').textContent = result.ok ? 'Hesap bilgileri guncellendi.' : result.error;
  if (result.ok) {
    state.hasRecovery = true;
    el('currentPassword').value = '';
    el('newPassword').value = '';
    el('authUsername').value = el('newUsername').value.trim();
    el('recoveryStatus').textContent = 'Kurtarma kodu ayarlandi. Guvenli yerde sakladiginiz kodu kullanin.';
  }
});

el('rotateRecoveryCode').addEventListener('click', async () => {
  const currentPassword = prompt('Kurtarma kodunu yenilemek icin mevcut sifrenizi girin:');
  if (currentPassword === null) return;
  const result = await window.api.rotateRecoveryCode(currentPassword);
  if (!result.ok) {
    el('settingsMessage').textContent = result.error;
    return;
  }
  el('settingsMessage').textContent = '';
  el('recoveryStatus').textContent = 'Yeni kurtarma kodu olusturuldu.';
  alert(`Yeni kurtarma kodunuz (guvenli bir yere kaydedin):\n\n${result.recoveryCode}`);
});

el('checkForUpdates').addEventListener('click', async () => {
  el('updateStatus').textContent = 'Guncellemeler kontrol ediliyor...';
  const result = await window.api.checkForUpdates();
  if (!result.ok) el('updateStatus').textContent = result.error;
});

el('downloadUpdate').addEventListener('click', async () => {
  el('downloadUpdate').disabled = true;
  const result = await window.api.downloadUpdate();
  if (!result.ok) {
    el('downloadUpdate').disabled = false;
    el('updateStatus').textContent = result.error;
  }
});

el('installUpdate').addEventListener('click', () => window.api.installUpdate());

window.api.onUpdateStatus(status => {
  if (status.state === 'checking') {
    el('updateStatus').textContent = 'Guncellemeler kontrol ediliyor...';
  } else if (status.state === 'available') {
    el('updateStatus').textContent = `Surum ${status.version} bulundu.`;
    el('downloadUpdate').classList.remove('hidden');
  } else if (status.state === 'not-available') {
    el('updateStatus').textContent = 'Uygulama guncel.';
    el('downloadUpdate').classList.add('hidden');
  } else if (status.state === 'downloading') {
    el('updateStatus').textContent = `Guncelleme indiriliyor: ${Math.floor(status.percent)}%`;
  } else if (status.state === 'downloaded') {
    el('updateStatus').textContent = `Surum ${status.version} indirildi ve kuruluma hazir.`;
    el('downloadUpdate').classList.add('hidden');
    el('installUpdate').classList.remove('hidden');
  } else if (status.state === 'error') {
    el('updateStatus').textContent = `Guncelleme hatasi: ${status.message}`;
  }
});

async function updateBrowserBounds() {
  if (!browserOpen) return;
  const host = el('browserHost').getBoundingClientRect();
  await window.api.setBrowserBounds({
    x: host.left,
    y: host.top,
    width: host.width,
    height: host.height
  });
}

async function openBrowser() {
  await window.api.openBrowser();
  browserOpen = true;
  el('browserPlaceholder').classList.add('hidden');
  el('browserStatus').textContent = 'Dijital Vergi Dairesi acildi';
  requestAnimationFrame(updateBrowserBounds);
}

el('openBrowserPlaceholder').addEventListener('click', openBrowser);
el('openBrowser').addEventListener('click', openBrowser);
el('openBrowserTop').addEventListener('click', () => {
  showPage('browser');
  openBrowser();
});
el('openPreviewTop').addEventListener('click', () => window.api.openPreview());
el('browserBack').addEventListener('click', () => window.api.browserBack());
el('browserForward').addEventListener('click', () => window.api.browserForward());
el('browserReload').addEventListener('click', () => window.api.browserReload());
window.addEventListener('resize', updateBrowserBounds);
window.addEventListener('scroll', updateBrowserBounds);

el('startSync').addEventListener('click', async () => {
  const taxpayerId = el('syncTaxpayer').value;
  if (!taxpayerId) {
    alert('Once mukellef secin.');
    return;
  }
  const result = await window.api.startPdfDownload({
    taxpayerId,
    days: Number(el('syncDays').value)
  });
  if (!result.ok) {
    alert(result.error);
    return;
  }
  await refreshData();
  showPage('notifications');
  alert(`${result.found} PDF dosyasi kontrol edildi. ${result.clickedPdfActions || 0} indirme aksiyonu denendi.`);
});

el('importTaxpayers').addEventListener('click', async () => {
  const button = el('importTaxpayers');
  button.disabled = true;
  el('importStatus').textContent = 'Mükellef listesi okunuyor...';
  try {
    const result = await window.api.importTaxpayers();
    if (!result.ok) {
      el('importStatus').textContent = result.error;
      alert(result.error);
      return;
    }
    await refreshData();
    const errors = result.errors || [];
    const errorSummary = errors.length
      ? `\n\nGeçiş yapılamayanlar:\n${errors.slice(0, 3).join('\n')}${errors.length > 3 ? `\n...ve ${errors.length - 3} kayıt daha.` : ''}`
      : '';
    el('importStatus').textContent = `${result.found} mükellef işlendi; ${result.transitionsSucceeded || 0}/${result.transitionsAttempted || 0} geçiş başarılı.`;
    alert(`${result.found} mukellef bulundu; ${result.added} yeni kayit eklendi, ${result.updated} kayit guncellendi.\nMükellef geçişi: ${result.transitionsSucceeded || 0}/${result.transitionsAttempted || 0}${errorSummary}`);
  } catch (error) {
    el('importStatus').textContent = `Aktarım başarısız: ${error.message}`;
    alert(`Aktarım başarısız: ${error.message}`);
  } finally {
    button.disabled = false;
  }
});

window.api.onTaxpayerImportProgress(progress => {
  if (progress.complete) return;
  el('importStatus').textContent = progress.current
    ? `${progress.current}/${progress.total}: ${progress.title || 'Mükellef'} geçişi deneniyor...`
    : `${progress.total} mükellef bulundu; aktarım başlıyor...`;
});

el('switchTaxpayer').addEventListener('click', async () => {
  const taxpayerId = el('syncTaxpayer').value;
  if (!taxpayerId) {
    alert('Once mukellef secin.');
    return;
  }
  const result = await window.api.switchTaxpayer(taxpayerId);
  if (!result.ok) alert(result.error);
});

initAuth();
