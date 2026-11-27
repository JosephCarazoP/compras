/**
 * KART. — Dual Persistence & Auth Store (Firebase Cloud + Local Multi-Account Fallback)
 *
 * Production mode: Uses Firebase Auth + Cloud Firestore (with offline IndexedDB persistence
 * and live onSnapshot synchronization across devices).
 * Instant mode: Works immediately out-of-the-box with isolated multi-account localStorage
 * and salted SHA-256 password hashing, plus one-click migration to Firebase Cloud.
 */
(function (root) {
  'use strict';

  const V = root.KartValidators;

  /**
   * Configuración oficial del proyecto Firebase (kart-acc10).
   * Conecta automáticamente la app con Firebase Auth y Cloud Firestore.
   */
  const DEFAULT_FIREBASE_CONFIG = Object.freeze({
    apiKey: 'AIzaSyD0lrTkis4PG3BlXulNu1G-bOW0ZI1g-SM',
    authDomain: 'kart-acc10.firebaseapp.com',
    projectId: 'kart-acc10',
    storageBucket: 'kart-acc10.firebasestorage.app',
    messagingSenderId: '22620875923',
    appId: '1:22620875923:web:62fe248ee2ac9aa6e4f166',
    measurementId: 'G-SSNNCB3HVL'
  });

  const KEYS = {
    FIREBASE_CONFIG: 'kart_v1_firebase_config',
    LOCAL_USERS: 'kart_v1_local_users',
    LOCAL_SESSION_UID: 'kart_v1_local_current_uid',
    LOCAL_DATA_PREFIX: 'kart_v1_data_'
  };

  const memoryFallback = Object.create(null);

  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (_e) {
      return Object.prototype.hasOwnProperty.call(memoryFallback, key) ? memoryFallback[key] : null;
    }
  }

  function storageSet(key, val) {
    memoryFallback[key] = String(val);
    try {
      localStorage.setItem(key, String(val));
    } catch (_e) {}
  }

  function storageRemove(key) {
    delete memoryFallback[key];
    try {
      localStorage.removeItem(key);
    } catch (_e) {}
  }

  function generateId(prefix) {
    const p = prefix || 'id';
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return p + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    }
    return p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function createDefaultSession() {
    return {
      active: false,
      title: 'Compra del día',
      budget: null,
      mode: 'planning',
      items: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  async function hashPassword(password, salt) {
    const material = salt + '::kart_pwd::' + password;
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const data = new TextEncoder().encode(material);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map(function (b) {
          return b.toString(16).padStart(2, '0');
        })
        .join('');
    }
    // Fallback deterministic hash for insecure/file:// contexts where crypto.subtle may be unavailable
    let h1 = 0xdeadbeef ^ material.length;
    let h2 = 0x41c6ce57 ^ material.length;
    for (let i = 0; i < material.length; i++) {
      const ch = material.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  function safeJsonParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (_err) {
      return fallback;
    }
  }

  function mapFirebaseError(err) {
    const code = (err && err.code) || '';
    const map = {
      'auth/email-already-in-use': 'Ya existe una cuenta registrada con este correo.',
      'auth/invalid-email': 'El correo electrónico no es válido.',
      'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
      'auth/user-not-found': 'No encontramos una cuenta con ese correo.',
      'auth/wrong-password': 'Correo o contraseña incorrectos.',
      'auth/invalid-credential': 'Correo o contraseña incorrectos.',
      'auth/too-many-requests': 'Demasiados intentos fallidos. Espera un momento e intenta de nuevo.',
      'auth/network-request-failed': 'Sin conexión a internet. Verifica tu red e intenta de nuevo.',
      'auth/operation-not-allowed':
        'Falta activar "Correo electrónico/contraseña" en Firebase Console (kart-acc10) -> Authentication -> Sign-in method.',
      'auth/configuration-not-found':
        'Falta activar Authentication (Correo/Contraseña) en Firebase Console (kart-acc10) -> Build -> Authentication -> Get started.',
      'auth/operation-not-supported-in-this-environment':
        'Firebase Auth requiere abrir la app desde http://localhost o https:// (no file://).',
      'permission-denied':
        'Permiso denegado en Firestore. Publica las reglas de firestore.rules en Firebase Console -> Firestore Database -> Rules.'
    };
    return map[code] || (err && err.message) || 'Ocurrió un error inesperado con Firebase.';
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        reject(new Error('Tiempo de espera agotado al conectar con Cloud Firestore.'));
      }, ms || 3500);
      promise.then(
        function (val) {
          clearTimeout(timer);
          resolve(val);
        },
        function (err) {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  // =========================================================================
  // Local Multi-Account Storage Adapter
  // =========================================================================

  function createLocalAdapter() {
    let authListener = null;

    function getUsers() {
      return safeJsonParse(storageGet(KEYS.LOCAL_USERS), []);
    }

    function saveUsers(users) {
      storageSet(KEYS.LOCAL_USERS, JSON.stringify(users));
    }

    function getUserDataKey(uid) {
      return KEYS.LOCAL_DATA_PREFIX + uid;
    }

    function readUserData(uid, fallbackProfile) {
      const raw = safeJsonParse(storageGet(getUserDataKey(uid)), null);
      if (raw && raw.profile && raw.activeSession && Array.isArray(raw.history)) {
        return raw;
      }
      const initial = {
        profile: fallbackProfile || {
          displayName: 'Usuario',
          email: '',
          currency: '₡',
          defaultBudget: 50000,
          updatedAt: new Date().toISOString()
        },
        activeSession: createDefaultSession(fallbackProfile ? fallbackProfile.defaultBudget : 150),
        history: []
      };
      storageSet(getUserDataKey(uid), JSON.stringify(initial));
      return initial;
    }

    function writeUserData(uid, data) {
      storageSet(getUserDataKey(uid), JSON.stringify(data));
    }

    function getCurrentUserRecord() {
      const uid = storageGet(KEYS.LOCAL_SESSION_UID);
      if (!uid) return null;
      return getUsers().find(function (u) {
        return u.uid === uid;
      }) || null;
    }

    function notifyAuth() {
      if (typeof authListener === 'function') {
        const rec = getCurrentUserRecord();
        authListener(rec ? { uid: rec.uid, email: rec.email, displayName: rec.displayName } : null);
      }
    }

    return {
      mode: 'local',

      listLocalAccountSummaries: function () {
        return getUsers().map(function (u) {
          return { uid: u.uid, email: u.email, displayName: u.displayName };
        });
      },

      onAuthStateChanged: function (cb) {
        authListener = cb;
        setTimeout(notifyAuth, 0);
        return function () {
          authListener = null;
        };
      },

      signUp: async function (email, password, displayName, currency) {
        const users = getUsers();
        const exists = users.some(function (u) {
          return u.email === email;
        });
        if (exists) {
          throw new Error('Ya existe una cuenta registrada con este correo.');
        }

        const uid = generateId('usr');
        const salt = generateId('slt');
        const passwordHash = await hashPassword(password, salt);

        const userRec = {
          uid: uid,
          email: email,
          displayName: displayName,
          salt: salt,
          passwordHash: passwordHash,
          createdAt: new Date().toISOString()
        };

        users.push(userRec);
        saveUsers(users);

        const profile = {
          displayName: displayName,
          email: email,
          currency: currency,
          updatedAt: new Date().toISOString()
        };

        writeUserData(uid, {
          profile: profile,
          activeSession: createDefaultSession(),
          history: []
        });

        storageSet(KEYS.LOCAL_SESSION_UID, uid);
        notifyAuth();
        return { uid: uid, email: email, displayName: displayName };
      },

      signIn: async function (email, password) {
        const users = getUsers();
        const userRec = users.find(function (u) {
          return u.email === email;
        });
        if (!userRec) {
          throw new Error('Correo o contraseña incorrectos.');
        }
        const computed = await hashPassword(password, userRec.salt);
        if (computed !== userRec.passwordHash) {
          throw new Error('Correo o contraseña incorrectos.');
        }
        storageSet(KEYS.LOCAL_SESSION_UID, userRec.uid);
        notifyAuth();
        return { uid: userRec.uid, email: userRec.email, displayName: userRec.displayName };
      },

      signOut: async function () {
        storageRemove(KEYS.LOCAL_SESSION_UID);
        notifyAuth();
      },

      loadAll: async function (uid) {
        const rec = getUsers().find(function (u) {
          return u.uid === uid;
        });
        const data = readUserData(uid, rec ? { displayName: rec.displayName, email: rec.email, currency: '$', defaultBudget: 150 } : null);
        // Ensure history is sorted newest first
        data.history.sort(function (a, b) {
          return (b.completedAt || b.dateISO || '').localeCompare(a.completedAt || a.dateISO || '');
        });
        return data;
      },

      subscribe: function (_uid, _handlers) {
        // Local mode writes directly from UI state; return no-op unsubscribe
        return function () {};
      },

      saveProfile: async function (uid, profile) {
        const data = readUserData(uid, profile);
        data.profile = Object.assign({}, data.profile, profile, { updatedAt: new Date().toISOString() });
        writeUserData(uid, data);

        // Keep displayName synced in users list
        const users = getUsers();
        const idx = users.findIndex(function (u) {
          return u.uid === uid;
        });
        if (idx !== -1) {
          users[idx].displayName = data.profile.displayName;
          saveUsers(users);
        }
        return data.profile;
      },

      saveActiveSession: async function (uid, session) {
        const data = readUserData(uid);
        data.activeSession = Object.assign({}, session, { updatedAt: new Date().toISOString() });
        writeUserData(uid, data);
        return data.activeSession;
      },

      addPurchase: async function (uid, purchase) {
        const data = readUserData(uid);
        const record = Object.assign({ id: generateId('pur') }, purchase);
        data.history.unshift(record);
        writeUserData(uid, data);
        return record;
      },

      deletePurchase: async function (uid, purchaseId) {
        const data = readUserData(uid);
        data.history = data.history.filter(function (p) {
          return p.id !== purchaseId;
        });
        writeUserData(uid, data);
      },

      replaceAllUserData: async function (uid, payload) {
        const current = readUserData(uid);
        const next = {
          profile: Object.assign({}, current.profile, payload.profile || {}, {
            email: current.profile.email,
            updatedAt: new Date().toISOString()
          }),
          activeSession: payload.activeSession || current.activeSession,
          history: Array.isArray(payload.history) ? payload.history : current.history
        };
        writeUserData(uid, next);
        return next;
      }
    };
  }

  // =========================================================================
  // Firebase Cloud Adapter (Auth + Cloud Firestore + Offline Persistence)
  // =========================================================================

  function createFirebaseAdapter(firebaseConfig) {
    if (typeof root.firebase === 'undefined') {
      throw new Error('El SDK de Firebase no está cargado. Verifica tu conexión a internet.');
    }
    if (root.location && root.location.protocol === 'file:') {
      throw new Error(
        'Estás abriendo index.html directamente (file://) y Google Firebase bloquea ese protocolo. Abre iniciar-app.bat o ejecuta "node server.js" y entra a http://localhost:3000 (tu proyecto kart-acc10 ya viene preconfigurado).'
      );
    }

    const appName = 'kart_' + firebaseConfig.projectId;
    let app = root.firebase.apps.find(function (a) {
      return a.name === appName;
    });
    if (!app) {
      app = root.firebase.initializeApp(firebaseConfig, appName);
    }

    const auth = app.auth();
    const db = app.firestore();
    const localMirror = createLocalAdapter();

    function readCache(uid, fallbackUser) {
      const key = KEYS.LOCAL_DATA_PREFIX + 'cloud_' + uid;
      const cached = safeJsonParse(storageGet(key), null);
      if (cached && cached.profile && cached.activeSession && Array.isArray(cached.history)) {
        return cached;
      }
      const localExisting = safeJsonParse(storageGet(KEYS.LOCAL_DATA_PREFIX + uid), null);
      if (localExisting && localExisting.profile && localExisting.activeSession) {
        return localExisting;
      }
      const initial = {
        profile: {
          displayName: (fallbackUser && fallbackUser.displayName) || 'Usuario',
          email: (fallbackUser && fallbackUser.email) || '',
          currency: '₡',
          defaultBudget: 50000,
          updatedAt: new Date().toISOString()
        },
        activeSession: createDefaultSession(150),
        history: []
      };
      storageSet(key, JSON.stringify(initial));
      return initial;
    }

    function writeCache(uid, data) {
      const key = KEYS.LOCAL_DATA_PREFIX + 'cloud_' + uid;
      storageSet(key, JSON.stringify(data));
    }

    function userRoot(uid) {
      return db.collection('users').doc(uid);
    }

    function profileRef(uid) {
      return userRoot(uid).collection('profile').doc('settings');
    }

    function sessionRef(uid) {
      return userRoot(uid).collection('activeSession').doc('current');
    }

    function historyCol(uid) {
      return userRoot(uid).collection('purchaseHistory');
    }

    return {
      mode: 'firebase',
      projectId: firebaseConfig.projectId,

      listLocalAccountSummaries: function () {
        return localMirror.listLocalAccountSummaries();
      },

      onAuthStateChanged: function (cb) {
        let settled = false;
        let activeCb = cb;

        // Also subscribe to localMirror in case Firebase Auth provider isn't enabled in Console yet
        const unsubLocal = localMirror.onAuthStateChanged(function (localUser) {
          if (localUser && (!auth.currentUser)) {
            settled = true;
            if (activeCb) activeCb(localUser);
          }
        });

        const safetyTimer = setTimeout(function () {
          if (!settled) {
            settled = true;
            if (activeCb) activeCb(null);
          }
        }, 2500);

        try {
          const unsubFb = auth.onAuthStateChanged(
            function (user) {
              settled = true;
              clearTimeout(safetyTimer);
              if (user) {
                if (activeCb) {
                  activeCb({
                    uid: user.uid,
                    email: user.email || '',
                    displayName: user.displayName || ''
                  });
                }
              } else {
                // Check if a fallback local session is active
                const localUid = storageGet(KEYS.LOCAL_SESSION_UID);
                if (!localUid && activeCb) {
                  activeCb(null);
                }
              }
            },
            function (_err) {
              settled = true;
              clearTimeout(safetyTimer);
              if (activeCb) activeCb(null);
            }
          );
          return function () {
            activeCb = null;
            clearTimeout(safetyTimer);
            unsubLocal();
            unsubFb();
          };
        } catch (_e) {
          clearTimeout(safetyTimer);
          return unsubLocal;
        }
      },

      signUp: async function (email, password, displayName, currency) {
        try {
          const cred = await auth.createUserWithEmailAndPassword(email, password);
          await cred.user.updateProfile({ displayName: displayName }).catch(function () {});

          const profile = {
            displayName: displayName,
            email: email,
            currency: currency,
            updatedAt: new Date().toISOString()
          };
          const initialSession = createDefaultSession();

          writeCache(cred.user.uid, {
            profile: profile,
            activeSession: initialSession,
            history: []
          });

          await withTimeout(
            Promise.all([profileRef(cred.user.uid).set(profile), sessionRef(cred.user.uid).set(initialSession)]),
            3000
          ).catch(function (fsErr) {
            console.warn('KART Firestore setup pending, using local mirror cache:', fsErr.message);
          });

          return { uid: cred.user.uid, email: email, displayName: displayName };
        } catch (err) {
          const code = (err && err.code) || '';
          if (
            code === 'auth/configuration-not-found' ||
            code === 'auth/operation-not-allowed' ||
            code === 'auth/operation-not-supported-in-this-environment' ||
            code === 'auth/network-request-failed'
          ) {
            const localUser = await localMirror.signUp(email, password, displayName, currency);
            writeCache(localUser.uid, await localMirror.loadAll(localUser.uid));
            return localUser;
          }
          throw new Error(mapFirebaseError(err));
        }
      },

      signIn: async function (email, password) {
        try {
          const cred = await auth.signInWithEmailAndPassword(email, password);
          return {
            uid: cred.user.uid,
            email: cred.user.email || email,
            displayName: cred.user.displayName || ''
          };
        } catch (err) {
          const code = (err && err.code) || '';
          if (
            code === 'auth/configuration-not-found' ||
            code === 'auth/operation-not-allowed' ||
            code === 'auth/operation-not-supported-in-this-environment' ||
            code === 'auth/network-request-failed'
          ) {
            return localMirror.signIn(email, password);
          }
          throw new Error(mapFirebaseError(err));
        }
      },

      signOut: async function () {
        await localMirror.signOut().catch(function () {});
        try {
          await auth.signOut();
        } catch (_err) {}
      },

      loadAll: async function (uid) {
        const currentUser = auth.currentUser;
        const cached = readCache(uid, currentUser);
        try {
          const [profSnap, sessSnap, histSnap] = await withTimeout(
            Promise.all([
              profileRef(uid).get(),
              sessionRef(uid).get(),
              historyCol(uid).orderBy('completedAt', 'desc').get()
            ]),
            3500
          );

          let profile;
          if (profSnap.exists) {
            profile = profSnap.data();
          } else {
            profile = cached.profile;
            profileRef(uid).set(profile).catch(function () {});
          }

          let activeSession;
          if (sessSnap.exists) {
            activeSession = sessSnap.data();
            if (!Array.isArray(activeSession.items)) activeSession.items = [];
          } else {
            activeSession = cached.activeSession;
            sessionRef(uid).set(activeSession).catch(function () {});
          }

          const history = [];
          histSnap.forEach(function (doc) {
            history.push(Object.assign({ id: doc.id }, doc.data()));
          });

          const fresh = {
            profile: profile,
            activeSession: activeSession,
            history: history.length > 0 ? history : cached.history
          };
          writeCache(uid, fresh);
          return fresh;
        } catch (err) {
          console.warn('KART Firestore unreachable or rules pending; loaded from local cache:', err.message);
          return cached;
        }
      },

      subscribe: function (uid, handlers) {
        const unsubs = [];
        try {
          if (handlers.onSession) {
            unsubs.push(
              sessionRef(uid).onSnapshot(
                function (snap) {
                  if (snap.exists) {
                    const data = snap.data();
                    if (!Array.isArray(data.items)) data.items = [];
                    const cached = readCache(uid);
                    cached.activeSession = data;
                    writeCache(uid, cached);
                    handlers.onSession(data);
                  }
                },
                function () {}
              )
            );
          }
          if (handlers.onHistory) {
            unsubs.push(
              historyCol(uid)
                .orderBy('completedAt', 'desc')
                .onSnapshot(
                  function (snap) {
                    const list = [];
                    snap.forEach(function (doc) {
                      list.push(Object.assign({ id: doc.id }, doc.data()));
                    });
                    const cached = readCache(uid);
                    cached.history = list;
                    writeCache(uid, cached);
                    handlers.onHistory(list);
                  },
                  function () {}
                )
            );
          }
        } catch (_e) {}
        return function () {
          unsubs.forEach(function (fn) {
            try {
              fn();
            } catch (_e) {}
          });
        };
      },

      saveProfile: async function (uid, profile) {
        const payload = Object.assign({}, profile, { updatedAt: new Date().toISOString() });
        const cached = readCache(uid);
        cached.profile = Object.assign({}, cached.profile, payload);
        writeCache(uid, cached);

        if (auth.currentUser && payload.displayName) {
          auth.currentUser.updateProfile({ displayName: payload.displayName }).catch(function () {});
        }
        await withTimeout(profileRef(uid).set(payload, { merge: true }), 3000).catch(function (err) {
          console.warn('KART saveProfile cached locally:', err.message);
        });
        return cached.profile;
      },

      saveActiveSession: async function (uid, session) {
        const payload = Object.assign({}, session, { updatedAt: new Date().toISOString() });
        const cached = readCache(uid);
        cached.activeSession = payload;
        writeCache(uid, cached);

        await withTimeout(sessionRef(uid).set(payload), 3000).catch(function (err) {
          console.warn('KART saveActiveSession cached locally:', err.message);
        });
        return payload;
      },

      addPurchase: async function (uid, purchase) {
        const customId = generateId('pur');
        const record = Object.assign({ id: customId }, purchase);
        const cached = readCache(uid);
        cached.history.unshift(record);
        writeCache(uid, cached);

        const toStore = Object.assign({}, purchase);
        await withTimeout(historyCol(uid).doc(customId).set(toStore), 3000).catch(function (err) {
          console.warn('KART addPurchase cached locally:', err.message);
        });
        return record;
      },

      deletePurchase: async function (uid, purchaseId) {
        const cached = readCache(uid);
        cached.history = cached.history.filter(function (p) {
          return p.id !== purchaseId;
        });
        writeCache(uid, cached);

        await withTimeout(historyCol(uid).doc(purchaseId).delete(), 3000).catch(function (err) {
          console.warn('KART deletePurchase cached locally:', err.message);
        });
      },

      replaceAllUserData: async function (uid, payload) {
        const cached = readCache(uid);
        const next = {
          profile: Object.assign({}, cached.profile, payload.profile || {}, {
            updatedAt: new Date().toISOString()
          }),
          activeSession: payload.activeSession || cached.activeSession,
          history: Array.isArray(payload.history) ? payload.history : cached.history
        };
        writeCache(uid, next);

        const ops = [];
        if (payload.profile) {
          ops.push(profileRef(uid).set(next.profile, { merge: true }));
        }
        if (payload.activeSession) {
          ops.push(sessionRef(uid).set(next.activeSession));
        }
        if (Array.isArray(payload.history)) {
          for (let i = 0; i < payload.history.length; i++) {
            const item = Object.assign({}, payload.history[i]);
            const customId = item.id || generateId('pur');
            delete item.id;
            ops.push(historyCol(uid).doc(customId).set(item));
          }
        }
        await withTimeout(Promise.all(ops), 4000).catch(function () {});
        return next;
      }
    };
  }

  // =========================================================================
  // Store Facade
  // =========================================================================

  function getSavedFirebaseConfig() {
    const raw = storageGet(KEYS.FIREBASE_CONFIG);
    if (raw !== null) {
      return safeJsonParse(raw, DEFAULT_FIREBASE_CONFIG);
    }
    return DEFAULT_FIREBASE_CONFIG;
  }

  function saveFirebaseConfig(config) {
    if (!config) {
      storageSet(KEYS.FIREBASE_CONFIG, 'null');
    } else {
      storageSet(KEYS.FIREBASE_CONFIG, JSON.stringify(config));
    }
  }

  function initStore() {
    const savedConfig = getSavedFirebaseConfig();
    if (savedConfig) {
      try {
        return createFirebaseAdapter(savedConfig);
      } catch (err) {
        console.warn('KART: Falling back to local store:', err.message);
      }
    }
    return createLocalAdapter();
  }

  root.KartStore = {
    DEFAULT_FIREBASE_CONFIG: DEFAULT_FIREBASE_CONFIG,
    generateId: generateId,
    todayISO: todayISO,
    createDefaultSession: createDefaultSession,
    getSavedFirebaseConfig: getSavedFirebaseConfig,
    saveFirebaseConfig: saveFirebaseConfig,
    createLocalAdapter: createLocalAdapter,
    createFirebaseAdapter: createFirebaseAdapter,
    initStore: initStore
  };
})(window);
