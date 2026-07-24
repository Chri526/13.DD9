// db.js — couche de données "cloud" : Firebase (comptes + permissions + métadonnées)
// + Cloudinary (hébergement des photos/vidéos). Voir config.js pour les identifiants
// et GUIDE-CONFIGURATION.md pour la mise en place complète.

let firebaseApp, auth, firestore;
let currentUser = null;
let isDD = false;
let authReadyResolve;
const authReady = new Promise((res) => { authReadyResolve = res; });

function initFirebase() {
  firebaseApp = firebase.initializeApp(window.FIREBASE_CONFIG);
  auth = firebase.auth();
  firestore = firebase.firestore();

  auth.onAuthStateChanged(async (user) => {
    if (!user) {
      // Personne n'est connecté : on ouvre une session anonyme automatiquement,
      // ce qui déclenchera à nouveau onAuthStateChanged avec ce nouvel utilisateur.
      try { await auth.signInAnonymously(); } catch (e) { console.error('Connexion anonyme impossible', e); }
      return;
    }
    currentUser = user;
    isDD = !!(user.email && user.email.toLowerCase() === (window.DD_EMAIL || '').toLowerCase());
    authReadyResolve();
    if (window.onAuthReady) window.onAuthReady();
  });
}

async function loginDD(email, password) {
  await auth.signInWithEmailAndPassword(email, password);
}

async function logoutDD() {
  await auth.signOut();
  // Après la déconnexion, onAuthStateChanged nous reconnectera automatiquement en mode anonyme.
}

function uid() {
  return 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
}

function uploadToCloudinary(file, onProgress) {
  const url = `https://api.cloudinary.com/v1_1/${window.CLOUDINARY_CLOUD_NAME}/auto/upload`;
  const form = new FormData();
  form.append('file', file);
  form.append('upload_preset', window.CLOUDINARY_UPLOAD_PRESET);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => { if (onProgress && e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const data = JSON.parse(xhr.responseText);
        resolve({ url: data.secure_url, type: file.type.startsWith('video') ? 'video' : 'image' });
      } else {
        reject(new Error('Échec de l\'envoi vers Cloudinary (' + xhr.status + ')'));
      }
    };
    xhr.onerror = () => reject(new Error('Erreur réseau pendant l\'envoi'));
    xhr.send(form);
  });
}

// entry: { id?, date, tag, title, note, authorName, _files: File[], _existingMedia: [{url,type}] }
async function addEntry(entry, onProgress) {
  await authReady;
  const newMedia = [];
  const files = entry._files || [];
  for (let i = 0; i < files.length; i++) {
    const uploaded = await uploadToCloudinary(files[i], (p) => onProgress && onProgress(i, files.length, p));
    newMedia.push(uploaded);
  }
  const existingMedia = entry._existingMedia || [];
  const doc = {
    date: entry.date,
    tag: entry.tag,
    title: entry.title,
    note: entry.note,
    authorName: entry.authorName || '',
    ownerId: currentUser.uid,
    media: [...existingMedia, ...newMedia],
    createdAt: entry.createdAt || Date.now()
  };
  if (entry.id) {
    await firestore.collection('entries').doc(entry.id).set(doc, { merge: true });
    return { id: entry.id, ...doc };
  }
  const ref = await firestore.collection('entries').add(doc);
  return { id: ref.id, ...doc };
}

async function deleteEntry(id) {
  await firestore.collection('entries').doc(id).delete();
}

// Écoute en direct des souvenirs visibles par l'utilisateur courant.
// Renvoie une fonction "unsubscribe" à appeler pour arrêter l'écoute (ex. lors d'un changement de compte).
function listenEntries(callback, onError) {
  let query;
  if (isDD) {
    query = firestore.collection('entries').orderBy('date', 'desc');
  } else {
    query = firestore.collection('entries').where('ownerId', '==', currentUser.uid);
  }
  return query.onSnapshot((snap) => {
    const entries = [];
    snap.forEach((doc) => entries.push({ id: doc.id, ...doc.data() }));
    if (!isDD) entries.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
    callback(entries);
  }, (err) => { console.error('Erreur de synchronisation', err); if (onError) onError(err); });
}

window.AlbumDB = {
  initFirebase, loginDD, logoutDD, addEntry, deleteEntry, listenEntries, uid,
  authReady,
  get currentUser() { return currentUser; },
  get isDD() { return isDD; }
};
