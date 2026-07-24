// app.js — logique de l'application Album Shanghai → Paris (version partagée en ligne)

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let currentEntries = [];
let pendingFiles = []; // {file: File|null, url, type, existingMediaObj?}
let editingId = null;
let galleryTagFilter = 'Tous';
let lightboxItems = [];
let lightboxIndex = 0;
let unsubscribeEntries = null;

// ---------- Toast ----------
function showToast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- Navigation ----------
function switchView(view) {
  $$('.view').forEach(v => v.classList.add('hidden-view'));
  $(`#view-${view}`).classList.remove('hidden-view');
  $$('.bottom-nav .bn-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'timeline') renderTimeline();
  if (view === 'gallery') renderGallery();
  if (view === 'add' && !editingId) resetForm();
}
$$('.bottom-nav .bn-item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
$('#btn-cancel-add').addEventListener('click', () => switchView('timeline'));
$('#btn-title-home').addEventListener('click', () => switchView('timeline'));

$('#btn-open-album').addEventListener('click', async () => {
  $('#cover').classList.add('hidden');
  $('#app').classList.add('active');
  try {
    await AlbumDB.authReady;
  } catch (e) {
    showToast('Connexion impossible — vérifiez le fichier config.js et votre connexion internet.');
    return;
  }
  subscribeToEntries();
  updateConnectionBadge();
});

// ---------- Abonnement en direct aux souvenirs ----------
function subscribeToEntries() {
  if (unsubscribeEntries) unsubscribeEntries();
  unsubscribeEntries = AlbumDB.listenEntries((entries) => {
    currentEntries = entries;
    const activeView = $$('.bottom-nav .bn-item.active')[0]?.dataset.view || 'timeline';
    if (activeView === 'timeline') renderTimeline();
    if (activeView === 'gallery') renderGallery();
  }, (err) => {
    showToast('Connexion impossible : vérifiez votre connexion internet.');
  });
}

window.onAuthReady = () => {
  updateConnectionBadge();
  if ($('#app').classList.contains('active')) subscribeToEntries();
};

function updateConnectionBadge() {
  const badge = $('#connection-badge');
  if (!badge) return;
  if (AlbumDB.isDD) {
    badge.textContent = '💛 Espace DD — vous voyez tous les souvenirs';
    badge.classList.add('dd');
  } else {
    badge.textContent = 'Vous voyez uniquement vos propres souvenirs';
    badge.classList.remove('dd');
  }
}

// ---------- Chronologie ----------
let entryRenderCounter = 0;

function renderTimeline() {
  const container = $('#timeline-container');
  if (!currentEntries.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="big">📮</div>
        <h3>Rien ici pour l'instant</h3>
        <p>Ajoutez votre premier souvenir de Shanghai pour commencer la chronologie.</p>
        <div style="margin-top:16px;"><button class="btn-dark" onclick="switchView('add')">Ajouter un souvenir</button></div>
      </div>`;
    return;
  }
  let html = '<div class="timeline">';
  let lastYear = null;
  entryRenderCounter = 0;
  for (const entry of currentEntries) {
    const year = (entry.date || '').slice(0, 4) || '—';
    if (year !== lastYear) { html += `<div class="year-heading">${year}</div>`; lastYear = year; }
    html += renderEntryCard(entry, entryRenderCounter++);
  }
  html += '</div>';
  container.innerHTML = html;
  attachEntryHandlers();
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function renderEntryCard(entry, index) {
  const media = entry.media || [];
  const hasMedia = media.length > 0;
  const mediaHtml = media.map((m, i) => `
    <div class="media-thumb" data-entry="${entry.id}" data-idx="${i}">
      ${m.type === 'video'
        ? `<video src="${m.url}" muted></video><div class="play-badge">▶</div>`
        : `<img src="${m.url}" loading="lazy" alt="">`}
    </div>`).join('');

  const canEdit = entry.ownerId === AlbumDB.currentUser?.uid;
  const authorTag = (AlbumDB.isDD && entry.authorName) ? `<span class="entry-tag">de ${escapeHTML(entry.authorName)}</span>` : '';
  const altClass = hasMedia && (index % 2 === 1) ? ' entry-card--alt' : '';

  const infoBlock = `
    <div class="entry-info">
      <div class="entry-top">
        <div>
          <span class="entry-date">${formatDate(entry.date)}</span>
          <span class="entry-tag">${entry.tag || ''}</span>
          ${authorTag}
        </div>
      </div>
      <h3>${escapeHTML(entry.title || '')}</h3>
      ${entry.note ? `<div class="note">${sanitizeHTML(entry.note)}</div>` : ''}
      ${canEdit ? `
      <div class="entry-actions">
        <button class="btn-edit" data-id="${entry.id}">Modifier</button>
        <button class="btn-delete" data-id="${entry.id}">Supprimer</button>
      </div>` : ''}
    </div>`;

  const mediaBlock = hasMedia ? `
    <div class="entry-media-side">
      <div class="entry-media-grid">${mediaHtml}</div>
    </div>` : '';

  return `
    <div class="entry-card${altClass}" data-id="${entry.id}">
      <div class="entry-body">
        ${infoBlock}
        ${mediaBlock}
      </div>
    </div>`;
}

function escapeHTML(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Nettoie le HTML produit par l'éditeur de texte enrichi : ne garde que la mise en
// forme (gras, italique, souligné, couleur, police, surlignage), rien d'exécutable.
const RT_ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'SPAN', 'FONT', 'DIV', 'BR']);
const RT_ALLOWED_STYLES = new Set(['color', 'background-color', 'font-family']);

function sanitizeHTML(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');

  function cleanNode(node) {
    Array.from(node.childNodes).forEach(cleanNode);
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (!RT_ALLOWED_TAGS.has(node.tagName)) {
        const parent = node.parentNode;
        while (node.firstChild) parent.insertBefore(node.firstChild, node);
        parent.removeChild(node);
        return;
      }
      const style = node.getAttribute('style');
      const face = node.getAttribute('face');
      Array.from(node.attributes).forEach(a => node.removeAttribute(a.name));
      if (style) {
        const kept = style.split(';').map(s => s.trim()).filter(Boolean).filter(rule => {
          const prop = rule.split(':')[0].trim().toLowerCase();
          return RT_ALLOWED_STYLES.has(prop);
        });
        if (kept.length) node.setAttribute('style', kept.join('; '));
      }
      if (face && node.tagName === 'FONT') node.setAttribute('face', face);
    } else if (node.nodeType === Node.COMMENT_NODE) {
      node.parentNode.removeChild(node);
    }
  }

  Array.from(doc.body.childNodes).forEach(cleanNode);
  return doc.body.innerHTML;
}

function attachEntryHandlers() {
  $$('.media-thumb').forEach(el => {
    el.addEventListener('click', () => {
      const entry = currentEntries.find(e => e.id === el.dataset.entry);
      openLightbox(entry.media, parseInt(el.dataset.idx, 10));
    });
  });
  $$('.btn-edit').forEach(el => el.addEventListener('click', () => editEntry(el.dataset.id)));
  $$('.btn-delete').forEach(el => el.addEventListener('click', () => confirmDelete(el.dataset.id)));
}

async function confirmDelete(id) {
  if (!confirm('Supprimer définitivement ce souvenir ?')) return;
  try {
    await AlbumDB.deleteEntry(id);
    showToast('Souvenir supprimé');
  } catch (e) {
    console.error(e);
    showToast('Suppression impossible');
  }
}

function editEntry(id) {
  const entry = currentEntries.find(e => e.id === id);
  if (!entry) return;
  editingId = id;
  $('#add-heading').textContent = 'Modifier le souvenir';
  $('#entry-id').value = entry.id;
  $('#entry-date').value = entry.date || '';
  $('#entry-tag').value = entry.tag || 'Quotidien';
  $('#entry-title').value = entry.title || '';
  $('#entry-note').innerHTML = sanitizeHTML(entry.note || '');
  $('#entry-author').value = entry.authorName || '';
  pendingFiles = (entry.media || []).map(m => ({ file: null, existingMediaObj: m, url: m.url, type: m.type }));
  renderPreviews();
  switchView('add');
}

// ---------- Galerie ----------
function renderGallery() {
  const tags = ['Tous', ...new Set(currentEntries.map(e => e.tag).filter(Boolean))];
  $('#gallery-filters').innerHTML = tags.map(t =>
    `<button class="filter-chip ${t === galleryTagFilter ? 'active' : ''}" data-tag="${t}">${t}</button>`
  ).join('');
  $$('.filter-chip').forEach(el => el.addEventListener('click', () => { galleryTagFilter = el.dataset.tag; renderGallery(); }));

  const items = [];
  currentEntries.forEach(entry => {
    if (galleryTagFilter !== 'Tous' && entry.tag !== galleryTagFilter) return;
    (entry.media || []).forEach((m, i) => items.push({ media: entry.media, idx: i, item: m }));
  });

  const grid = $('#gallery-container');
  if (!items.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><div class="big">🖼️</div><h3>Aucune photo ici</h3><p>Ajoutez des souvenirs avec des photos ou vidéos pour remplir la galerie.</p></div>`;
    return;
  }
  grid.innerHTML = items.map((it, gi) => `
    <div class="media-thumb" data-gi="${gi}">
      ${it.item.type === 'video'
        ? `<video src="${it.item.url}" muted></video><div class="play-badge">▶</div>`
        : `<img src="${it.item.url}" loading="lazy" alt="">`}
    </div>`).join('');

  $$('#gallery-container .media-thumb').forEach((el, gi) => {
    el.addEventListener('click', () => { const it = items[gi]; openLightbox(it.media, it.idx); });
  });
}

// ---------- Lightbox ----------
function openLightbox(mediaArr, idx) {
  lightboxItems = mediaArr; lightboxIndex = idx;
  renderLightbox();
  $('#lightbox').classList.add('active');
}
function renderLightbox() {
  const m = lightboxItems[lightboxIndex];
  $('#lightbox-content').innerHTML = m.type === 'video'
    ? `<video src="${m.url}" controls autoplay></video>`
    : `<img src="${m.url}" alt="">`;
}
$('#lightbox-close').addEventListener('click', () => $('#lightbox').classList.remove('active'));
$('#lightbox').addEventListener('click', (e) => { if (e.target.id === 'lightbox') $('#lightbox').classList.remove('active'); });
$('#lightbox-prev').addEventListener('click', () => { lightboxIndex = (lightboxIndex - 1 + lightboxItems.length) % lightboxItems.length; renderLightbox(); });
$('#lightbox-next').addEventListener('click', () => { lightboxIndex = (lightboxIndex + 1) % lightboxItems.length; renderLightbox(); });
document.addEventListener('keydown', (e) => {
  if (!$('#lightbox').classList.contains('active')) return;
  if (e.key === 'Escape') $('#lightbox').classList.remove('active');
  if (e.key === 'ArrowLeft') $('#lightbox-prev').click();
  if (e.key === 'ArrowRight') $('#lightbox-next').click();
});

// ---------- Formulaire d'ajout ----------
function resetForm() {
  editingId = null;
  pendingFiles = [];
  $('#add-heading').textContent = 'Ajouter un souvenir';
  $('#entry-form').reset();
  $('#entry-id').value = '';
  $('#entry-date').valueAsDate = new Date();
  $('#entry-note').innerHTML = '';
  $('#entry-author').value = localStorage.getItem('dd_album_author_name') || '';
  renderPreviews();
  $('#upload-progress').style.display = 'none';
}

const dropzone = $('#dropzone');
const fileInput = $('#file-input');
dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
dropzone.addEventListener('drop', (e) => { e.preventDefault(); dropzone.classList.remove('drag'); handleFiles(e.dataTransfer.files); });
fileInput.addEventListener('change', () => handleFiles(fileInput.files));

function handleFiles(fileList) {
  Array.from(fileList).forEach(file => {
    const type = file.type.startsWith('video') ? 'video' : 'image';
    pendingFiles.push({ file, url: URL.createObjectURL(file), type });
  });
  fileInput.value = '';
  renderPreviews();
}

function renderPreviews() {
  const grid = $('#preview-grid');
  grid.innerHTML = pendingFiles.map((p, i) => `
    <div class="preview-item">
      ${p.type === 'video' ? `<video src="${p.url}" muted></video>` : `<img src="${p.url}">`}
      <button type="button" class="remove" data-i="${i}">×</button>
    </div>`).join('');
  $$('#preview-grid .remove').forEach(btn => btn.addEventListener('click', () => {
    pendingFiles.splice(parseInt(btn.dataset.i, 10), 1);
    renderPreviews();
  }));
}

// ---------- Éditeur de texte enrichi ----------
const noteEditable = $('#entry-note');
let savedNoteRange = null;

function saveNoteSelection() {
  const sel = window.getSelection();
  if (sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    if (noteEditable.contains(range.commonAncestorContainer)) {
      savedNoteRange = range.cloneRange();
    }
  }
}
noteEditable.addEventListener('mouseup', saveNoteSelection);
noteEditable.addEventListener('keyup', saveNoteSelection);

function restoreNoteSelection() {
  if (!savedNoteRange) { noteEditable.focus(); return; }
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(savedNoteRange);
}

noteEditable.addEventListener('input', () => {
  if (noteEditable.textContent.trim() === '') noteEditable.innerHTML = '';
});

// Boutons Gras / Italique / Souligné — mousedown preventDefault empêche
// de perdre la sélection en cours dans l'éditeur.
$$('#note-toolbar .rt-btn[data-cmd]').forEach(btn => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    document.execCommand(btn.dataset.cmd, false, null);
  });
});

// Nuances de couleur (texte et surlignage)
$$('#note-toolbar .rt-swatches').forEach(group => {
  const mode = group.dataset.mode;
  group.querySelectorAll('.rt-swatch').forEach(sw => {
    sw.addEventListener('mousedown', (e) => e.preventDefault());
    sw.addEventListener('click', () => {
      const color = sw.dataset.color;
      if (mode === 'fore') {
        document.execCommand('foreColor', false, color);
      } else {
        document.execCommand('hiliteColor', false, color);
      }
    });
  });
});

// Police — un <select> vole nécessairement le focus à l'ouverture,
// on restaure donc la sélection sauvegardée avant d'appliquer.
$('#note-font').addEventListener('change', () => {
  restoreNoteSelection();
  const font = $('#note-font').value;
  if (font) document.execCommand('fontName', false, font);
  $('#note-font').value = '';
});

// Emoji
$('#btn-emoji-toggle').addEventListener('mousedown', (e) => e.preventDefault());
$('#btn-emoji-toggle').addEventListener('click', () => {
  $('#emoji-panel').classList.toggle('hidden-view');
});
$$('#emoji-panel button').forEach(btn => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    document.execCommand('insertText', false, btn.dataset.emoji);
    $('#emoji-panel').classList.add('hidden-view');
  });
});
document.addEventListener('click', (e) => {
  if (!$('.rt-emoji-wrap').contains(e.target)) $('#emoji-panel').classList.add('hidden-view');
});

$('#entry-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const saveBtn = $('#btn-save-entry');
  const progressWrap = $('#upload-progress');
  const progressBar = progressWrap.firstElementChild;
  saveBtn.disabled = true;
  progressWrap.style.display = 'block';
  progressBar.style.width = '2%';
  try {
    const newFiles = pendingFiles.filter(p => p.file).map(p => p.file);
    const existingMedia = pendingFiles.filter(p => p.existingMediaObj).map(p => p.existingMediaObj);
    const authorName = $('#entry-author').value.trim();
    if (authorName) localStorage.setItem('dd_album_author_name', authorName);

    await AlbumDB.addEntry({
      id: editingId || undefined,
      date: $('#entry-date').value,
      tag: $('#entry-tag').value,
      title: $('#entry-title').value.trim(),
      note: sanitizeHTML($('#entry-note').innerHTML.trim()),
      authorName,
      _files: newFiles,
      _existingMedia: existingMedia
    }, (fileIndex, totalFiles, progress) => {
      const overall = ((fileIndex + progress) / Math.max(totalFiles, 1)) * 100;
      progressBar.style.width = Math.min(overall, 99) + '%';
    });

    progressBar.style.width = '100%';
    showToast(editingId ? 'Souvenir mis à jour' : 'Souvenir envoyé ✓');
    resetForm();
    switchView('timeline');
  } catch (err) {
    console.error(err);
    showToast('Erreur pendant l\'envoi — vérifiez votre connexion et réessayez.');
  } finally {
    saveBtn.disabled = false;
    setTimeout(() => { progressWrap.style.display = 'none'; progressBar.style.width = '0%'; }, 600);
  }
});

// ---------- Espace DD (connexion / déconnexion) ----------
function renderDDPanel() {
  const panel = $('#dd-panel');
  if (AlbumDB.isDD) {
    panel.innerHTML = `
      <p style="color:var(--sage); font-weight:600;">💛 Vous êtes connecté en tant que DD — vous voyez tous les souvenirs de tout le monde, en direct.</p>
      <button class="btn-outline" id="btn-dd-logout">Se déconnecter</button>`;
    $('#btn-dd-logout').addEventListener('click', async () => {
      await AlbumDB.logoutDD();
      showToast('Déconnecté de l\'espace DD');
      renderDDPanel();
    });
  } else {
    panel.innerHTML = `
      <div class="field"><label>Email</label><input type="text" id="dd-email" autocomplete="username"></div>
      <div class="field"><label>Mot de passe</label><input type="password" id="dd-password" autocomplete="current-password"></div>
      <button class="btn-dark" id="btn-dd-login">Se connecter</button>
      <p id="dd-login-error" style="color:var(--sunset-dark); font-size:0.85rem; margin-top:10px; display:none;"></p>`;
    $('#btn-dd-login').addEventListener('click', async () => {
      const email = $('#dd-email').value.trim();
      const password = $('#dd-password').value;
      const errEl = $('#dd-login-error');
      errEl.style.display = 'none';
      try {
        await AlbumDB.loginDD(email, password);
        showToast('Connecté en tant que DD 💛');
        renderDDPanel();
        updateConnectionBadge();
        subscribeToEntries();
      } catch (err) {
        errEl.textContent = 'Connexion impossible : email ou mot de passe incorrect.';
        errEl.style.display = 'block';
      }
    });
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err));
  });
}

// ---------- Démarrage ----------
AlbumDB.initFirebase();
renderDDPanel();

// expose pour les onclick inline
window.switchView = switchView;
