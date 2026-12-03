/* ============================================================================
 * Sandify Offline Audio Storage Engine (offline-db.js)
 * Stores real MP4/MP3 audio Blobs + Cover Blobs in device IndexedDB
 * Zero server cost, works 100% in Airplane Mode / Offline on Phone & PC.
 * ============================================================================ */
'use strict';

(function (global) {
  const DB_NAME = 'sandify_offline_v1';
  const STORE_NAME = 'tracks';
  const DB_VERSION = 1;

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in global)) {
        reject(new Error('Offline storage (IndexedDB) not supported in this browser.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open offline DB.'));
    });
  }

  async function saveTrackOffline(track, audioBlob, coverBlob) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record = {
        id: track.id,
        title: track.title,
        artist: track.artist,
        cover: track.cover || '/icons/icon-192.png',
        audioBlob,
        coverBlob: coverBlob || null,
        sizeBytes: audioBlob.size || 0,
        savedAt: new Date().toISOString()
      };
      store.put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error('Failed to save track offline.'));
    });
  }

  async function getOfflineTrack(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function getAllOfflineTracks() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) =>
          String(b.savedAt || '').localeCompare(String(a.savedAt || ''))
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteOfflineTrack(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAllOffline() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  global.SandifyOfflineDB = Object.freeze({
    saveTrackOffline,
    getOfflineTrack,
    getAllOfflineTracks,
    deleteOfflineTrack,
    clearAllOffline
  });
})(window);
