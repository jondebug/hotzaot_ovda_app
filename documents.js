// Keep Firebase references and CryptoKeys outside Alpine's reactive proxies.
const familyDocuments = (() => {
  const sessionKey = 'ovda.documents.v1';
  const encoder = new TextEncoder();
  const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  const random = size => crypto.getRandomValues(new Uint8Array(size));
  let vault = null;
  let revision = 0;

  function encode(bytes) {
    let result = '';
    for (let i = 0; i < bytes.length; i += 24576) {
      result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
    }
    return result;
  }

  async function seal(key, label, bytes) {
    const iv = random(12);
    const params = { name: 'AES-GCM', iv, additionalData: encoder.encode(label) };
    const encrypted = await crypto.subtle.encrypt(params, key, bytes);
    return encode(iv) + encode(new Uint8Array(encrypted));
  }

  async function open(key, label, value) {
    const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
    const params = { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(label) };
    return crypto.subtle.decrypt(params, key, bytes.subarray(12));
  }

  function validFile(file) {
    if (!file.size || file.size > 8 * 1024 * 1024 || !/\.(pdf|jpe?g|png|docx|xlsx)$/i.test(file.name)) {
      alert('יש לבחור קובץ נתמך שאינו ריק, עד 8 MB.');
      return false;
    }
    return true;
  }

  // New uploads require only the public key. Keep the sender's non-exportable
  // AES key locally, and wrap a copy for recovery on the owner's device.
  const recipient = {"kty":"RSA","n":"q6NG1vgzH-siJ2k0vDTBu8ggJCxQLi9AEVtYr_wmqIRVxsclYCKmbg5eqB2iZrx45OEF4I_FhiRbfeeEKLX4yOy-sj1d_E_MPypiP3JOEQ1kNMczfS-yPse6ReItgTsTvMUrPw1BcXiwdfXLT8M_jdV5r8hMl-6xEweKGUGB1DsxUQF-eMIEyVqafUCL00sEDoGLDD1v2xlC2FM6DbCe7SxzMGnrGwq31gAOD4AzjP8ibmDzjlngr7Q1sG0O_AF7XFp-uZLDzW_NWwMMfANFYjMYMj-qql5uUAqZJYOuC3yOePFQGp9Gz3zJwuWw2cw3JE7O6yxoa-5ErZ32G9WRdSNSLGyYhwgNqTqGim0ZUguyhWkhxQo58KK-F4yTd9kbANgw9YG9smqqUhIUUD0MjbkJnV76ysWkaHpQY81OHz0QwtaD7Vb_BmMkpNYjgXuM3xq6lC2f_qkmIhJl6bsGipS12G_2d7aIxKCj_FOZITZM03Gmg2YlrcNUlyDLNHfj","e":"AQAB"};
  const rsa = {name:'RSA-OAEP', hash:'SHA-256'};
  const folder = 'familyFiles/receipts-v2';
  const keys = new Map();
  let owner, inbox, snapshot = {}, generation = 0;

  function deviceKey(id, key) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ovda-receipts', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('keys');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('keys', key ? 'readwrite' : 'readonly');
        const store = tx.objectStore('keys');
        const op = key ? store.put(key, id) : store.get(id);
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }

  async function readInbox(app) {
    const current = ++generation;
    const result = await Promise.allSettled(Object.entries(snapshot).map(async ([id, item]) => {
      let key = keys.get(id) || await deviceKey(id).catch(() => null);
      if (!key && owner) {
        key = await crypto.subtle.unwrapKey('raw', Uint8Array.from(atob(item.wrapped), c => c.charCodeAt(0)),
          owner, {name:'RSA-OAEP', label:encoder.encode(id)}, 'AES-GCM', false, ['decrypt']);
      }
      if (!key) return null;
      const bytes = await open(key, 'meta/' + id, item.meta);
      return { ...JSON.parse(new TextDecoder().decode(bytes)), id, receipt:true, key };
    }));
    if (current !== generation) return;
    app.receipts = result.flatMap(r => r.value ? [r.value] : []).sort((a,b) => b.time - a.time);
    if (result.some(r => r.status === 'rejected')) app.fileError = 'חלק מהקבצים לא נטענו.';
  }

  return {
    receipts: [], legacy: [], recovered: false,
    documents() { return [...this.receipts, ...this.legacy]; },
    activeFolder: 'family',
    folders: [
      { id:'expenses', title:'קבלות וקבצי הוצאות' },
      { id:'family', title:'מסמכים משפחתיים' }
    ],
    openFolder(id) {
      this.activeFolder = id;
      this.searchFiles = '';
    },
    folderFiles(id) {
      // Older files only stored a transaction ID for attached documents.
      return this.documents().filter(doc =>
        (doc.tx || doc.category === 'expenses' ? 'expenses' : 'family') === id);
    },
    visibleFiles() {
      const query = this.searchFiles.trim().toLowerCase();
      return this.folderFiles(this.activeFolder).filter(doc => doc.name.toLowerCase().includes(query));
    },
    unlocked: false, code: '', reveal: false, fileBusy: false,
    pending: null, fileError: '', searchFiles: '',

    restoreDocuments() {
      inbox = firebase.database().ref(folder);
      inbox.child('index').on('value', snap => {
        snapshot = snap.val() || {};
        readInbox(this);
      }, () => { this.fileError = 'טעינת הקבצים נכשלה.'; });
      try {
        this.code = sessionStorage.getItem(sessionKey) || localStorage.getItem(sessionKey) || '';
        if (this.code) this.unlock();
      } catch {}
    },

    async recover(input) {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      try {
        const jwk = JSON.parse(await file.text());
        if (jwk.n !== recipient.n || jwk.e !== recipient.e) throw Error();
        owner = await crypto.subtle.importKey('jwk', jwk, rsa, false, ['unwrapKey']);
        this.recovered = true;
        this.fileError = '';
        await readInbox(this);
      } catch { alert('מפתח השחזור אינו מתאים.'); }
    },

    forgetOwner() {
      owner = null;
      this.recovered = false;
      this.receipts = [];
      readInbox(this);
    },

    async unlock() {
      if (this.fileBusy || this.unlocked) return;
      this.fileBusy = true;
      this.fileError = '';
      try {
        const code = this.code.trim().toLowerCase();
        if (!/^[a-f0-9]{32}$/.test(code)) throw Error();
        const raw = Uint8Array.from(code.match(/../g), part => parseInt(part, 16));
        const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']);
        const path = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)));
        const ref = firebase.database().ref('familyFiles/v1/' + path);
        if (!(await ref.child('created').once('value')).exists()) throw Error();
        const index = ref.child('index');
        vault = { key, ref, index, path };
        this.code = code;
        this.unlocked = true;
        this.reveal = false;
        try { sessionStorage.setItem(sessionKey, code); } catch {}
        index.on('value', async snap => {
          if (vault?.key !== key) return;
          const version = ++revision;
          const results = await Promise.allSettled(Object.entries(snap.val() || {}).map(async ([id, data]) => {
            const bytes = await open(key, 'meta/' + id, data);
            return { ...JSON.parse(new TextDecoder().decode(bytes)), id };
          }));
          if (version !== revision || vault?.key !== key) return;
          this.legacy = results.filter(r => r.status === 'fulfilled').map(r => r.value).sort((a,b) => b.time - a.time);
          this.fileError = results.length === this.legacy.length ? '' : 'חלק מהמסמכים לא נטענו.';
        }, () => { this.fileError = 'אין גישה לרשימת המסמכים.'; });
      } catch {
        this.fileError = 'פתיחת התיקייה נכשלה. בדקו את הקוד ואת החיבור לרשת.';
      } finally { this.fileBusy = false; }
    },

    lock() {
      vault?.index.off();
      vault = null;
      this.legacy = [];
      try { localStorage.removeItem(sessionKey); } catch {}
      this.code = this.searchFiles = this.fileError = '';
      this.unlocked = this.reveal = false;
      try { sessionStorage.removeItem(sessionKey); } catch {}
    },

    filesFor(id) {
      return this.documents().filter(doc => doc.tx === id);
    },

    selectFile(input, receipt) {
      const file = input.files[0];
      input.value = '';
      if (!file || !validFile(file)) return;
      if (receipt) this.pending = file;
      else this.uploadDocument(file);
    },

    async documentUpdates(file, tx = null) {
      const id = inbox.push().key;
      const meta = { name: file.name, size: file.size, time: Date.now(), tx,
        category: tx ? 'expenses' : this.activeFolder };
      const raw = random(32);
      const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']);
      const pub = await crypto.subtle.importKey('jwk', recipient, rsa, false, ['encrypt']);
      const wrapped = await crypto.subtle.encrypt({name:'RSA-OAEP', label:encoder.encode(id)}, pub, raw);
      keys.set(id, key);
      try { await deviceKey(id, key); }
      catch { this.fileError = 'הדפדפן לא שמר גישה לקובץ. לאחר רענון יידרש מפתח שחזור.'; }
      return {
        ['index/' + id]: { wrapped:encode(new Uint8Array(wrapped)),
          meta:await seal(key, 'meta/' + id, encoder.encode(JSON.stringify(meta))) },
        ['data/' + id]: await seal(key, 'data/' + id, await file.arrayBuffer())
      };
    },

    async saveWithReceipt(id, value) {
      const changes = { ['transactions/' + id]: value };
      const files = await this.documentUpdates(this.pending, id);
      for (const [name, data] of Object.entries(files)) {
        changes[folder + '/' + name] = data;
      }
      await firebase.database().ref().update(changes);
      this.openFolder('expenses');
    },

    async uploadDocument(file) {
      this.fileBusy = true;
      try {
        await inbox.update(await this.documentUpdates(file));
        this.searchFiles = "";
      } catch { alert('העלאת הקובץ נכשלה. נסו שוב.'); }
      finally { this.fileBusy = false; }
    },

    async downloadDocument(doc) {
      this.fileBusy = true;
      try {
        const { key, ref } = doc.receipt ? {key:doc.key, ref:inbox} : vault;
        const label = 'data/' + doc.id;
        const bytes = await open(key, label, (await ref.child(label).once('value')).val());
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
        a.download = doc.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      } catch { alert('לא ניתן להוריד את הקובץ.'); }
      finally { this.fileBusy = false; }
    },

    async removeDocument(doc) {
      if (!confirm('למחוק לצמיתות את ' + doc.name + ' מהתיקייה המשפחתית ומכל התנועות?')) return;
      this.fileBusy = true;
      try {
        await (doc.receipt ? inbox : vault.ref).update({ ['index/' + doc.id]: null, ['data/' + doc.id]: null });
      } catch { alert('מחיקת הקובץ נכשלה.'); }
      finally { this.fileBusy = false; }
    }
  };
})();
