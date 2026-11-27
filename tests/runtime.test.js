const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

test('User exact firebaseConfig snippet parses cleanly (with semicolon or trailing backslash)', () => {
  const V = require('../js/validators.js');
  const snippet1 = `{
  apiKey: "AIzaSyD0lrTkis4PG3BlXulNu1G-bOW0ZI1g-SM",
  authDomain: "kart-acc10.firebaseapp.com",
  projectId: "kart-acc10",
  storageBucket: "kart-acc10.firebasestorage.app",
  messagingSenderId: "22620875923",
  appId: "1:22620875923:web:62fe248ee2ac9aa6e4f166",
  measurementId: "G-SSNNCB3HVL"
};`;
  const r1 = V.parseAndValidateFirebaseConfig(snippet1);
  assert.equal(r1.valid, true);
  assert.equal(r1.value.projectId, 'kart-acc10');

  const snippet2 = snippet1 + '\\';
  const r2 = V.parseAndValidateFirebaseConfig(snippet2);
  assert.equal(r2.valid, true);
  assert.equal(r2.value.apiKey, 'AIzaSyD0lrTkis4PG3BlXulNu1G-bOW0ZI1g-SM');
});

test('Store initializes cleanly in Firebase mode on http://localhost:3000 and does not throw', async () => {
  const rootDir = path.join(__dirname, '..');
  const validatorsCode = fs.readFileSync(path.join(rootDir, 'js', 'validators.js'), 'utf8');
  const storeCode = fs.readFileSync(path.join(rootDir, 'js', 'store.js'), 'utf8');

  const storage = new Map();
  let authCb = null;

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    location: { protocol: 'http:', host: 'localhost:3000' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    firebase: {
      apps: [],
      initializeApp: (cfg, name) => {
        const app = {
          name,
          options: cfg,
          auth: () => ({
            currentUser: null,
            onAuthStateChanged: (cb) => {
              authCb = cb;
              setTimeout(() => cb(null), 5);
              return () => {};
            }
          }),
          firestore: () => ({
            collection: () => ({
              doc: () => ({
                collection: () => ({
                  doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }),
                  orderBy: () => ({ get: async () => ({ forEach: () => {} }) })
                })
              })
            })
          })
        };
        sandbox.firebase.apps.push(app);
        return app;
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(validatorsCode, sandbox);
  vm.runInContext(storeCode, sandbox);

  const adapter = sandbox.KartStore.initStore();
  assert.equal(adapter.mode, 'firebase');
  assert.equal(adapter.projectId, 'kart-acc10');

  const received = await new Promise((resolve) => {
    adapter.onAuthStateChanged((user) => resolve(user));
  });
  assert.equal(received, null);
});

test('Built-in server.js serves index.html, styles.css, logo.svg, and all JS files with HTTP 200', async () => {
  const { spawn } = require('node:child_process');
  const port = 34567;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(port) }),
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
    child.stdout.on('data', (d) => {
      if (String(d).includes(String(port))) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error('server exited ' + code));
    });
  });

  function fetchUrl(urlPath) {
    return new Promise((resolve, reject) => {
      http.get('http://127.0.0.1:' + port + urlPath, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, contentType: res.headers['content-type'], body }));
      }).on('error', reject);
    });
  }

  try {
    const rootRes = await fetchUrl('/');
    assert.equal(rootRes.status, 200);
    assert.match(rootRes.contentType, /text\/html/);
    assert.match(rootRes.body, /id="auth-screen" class="auth-screen"/);

    for (const asset of ['/styles.css', '/logo.svg', '/js/validators.js', '/js/store.js', '/js/app.js']) {
      const r = await fetchUrl(asset);
      assert.equal(r.status, 200, 'Failed asset: ' + asset);
      assert.ok(r.body.length > 100, 'Empty asset: ' + asset);
    }

    const html = rootRes.body;
    const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    const dupes = ids.filter((x, i) => ids.indexOf(x) !== i);
    assert.deepEqual(dupes, [], 'Duplicate IDs in index.html: ' + dupes.join(', '));
    assert.equal((html.match(/<\/head>/g) || []).length, 1);
    assert.equal((html.match(/<body/g) || []).length, 1);
    assert.equal((html.match(/<\/body>/g) || []).length, 1);
  } finally {
    child.kill();
  }
});
