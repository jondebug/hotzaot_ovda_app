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

  return {
    documents: [], unlocked: false, code: '', reveal: false, fileBusy: false,
    pending: null, fileError: '', searchFiles: '',

    restoreDocuments() {
      try {
        this.code = sessionStorage.getItem(sessionKey) || localStorage.getItem(sessionKey) || '';
      } catch {}
      const link = location.hash.match(/^#family=([a-f0-9]{32})$/i);
      if (link) {
        this.code = link[1];
        history.replaceState(null, '', location.pathname + location.search);
      }
      if (this.code) this.unlock(false, !!link);
    },

    async copyFamilyLink() {
      const url = location.origin + location.pathname + '#family=' + this.code;
      if (!confirm('כל מי שמקבל את הקישור יוכל לפתוח את המסמכים. לשתף רק עם המשפחה. להעתיק?')) return;
      try {
        await navigator.clipboard.writeText(url);
        alert('הקישור הועתק.');
      } catch { prompt('העתיקו את הקישור הפרטי:', url); }
    },

    async unlock(create = false, remember = false) {
      if (this.fileBusy || this.unlocked) return;
      if (create && !confirm('ליצור תיקייה חדשה? אם כבר קיבלתם קוד משפחתי, בטלו והזינו אותו. יש לשמור את הקוד במקום בטוח. אין אפשרות לשחזר אותו.')) return;
      this.fileBusy = true;
      this.fileError = '';
      try {
        const code = create ? hex(random(16)) : this.code.trim().toLowerCase();
        if (!/^[a-f0-9]{32}$/.test(code)) throw Error();
        const raw = Uint8Array.from(code.match(/../g), part => parseInt(part, 16));
        const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']);
        const path = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)));
        const ref = firebase.database().ref('familyFiles/v1/' + path);
        if (create) await ref.child('created').set(true);
        else if (!(await ref.child('created').once('value')).exists()) throw Error();
        const index = ref.child('index');
        vault = { key, ref, index, path };
        this.code = code;
        this.unlocked = true;
        this.reveal = create;
        if (remember) {
          try { localStorage.setItem(sessionKey, code); } catch {}
        }
        try { sessionStorage.setItem(sessionKey, code); } catch {}
        index.on('value', async snap => {
          if (vault?.key !== key) return;
          const version = ++revision;
          const results = await Promise.allSettled(Object.entries(snap.val() || {}).map(async ([id, data]) => {
            const bytes = await open(key, 'meta/' + id, data);
            return { ...JSON.parse(new TextDecoder().decode(bytes)), id };
          }));
          if (version !== revision || vault?.key !== key) return;
          this.documents = results.filter(r => r.status === 'fulfilled').map(r => r.value).sort((a,b) => b.time - a.time);
          this.fileError = results.length === this.documents.length ? '' : 'חלק מהמסמכים לא נטענו.';
        }, () => { this.fileError = 'אין גישה לרשימת המסמכים.'; });
      } catch {
        this.fileError = 'פתיחת התיקייה נכשלה. בדקו את הקוד ואת החיבור לרשת.';
      } finally { this.fileBusy = false; }
    },

    lock() {
      vault?.index.off();
      vault = null;
      this.documents = [];
      this.pending = null;
      this.code = this.searchFiles = this.fileError = '';
      this.unlocked = this.reveal = false;
      try { localStorage.removeItem(sessionKey); } catch {}
      try { sessionStorage.removeItem(sessionKey); } catch {}
    },

    filesFor(id) {
      return this.documents.filter(doc => doc.tx === id);
    },

    selectFile(input, receipt) {
      const file = input.files[0];
      input.value = '';
      if (!file || !validFile(file)) return;
      if (receipt) this.pending = file;
      else this.uploadDocument(file);
    },

    async documentUpdates(file, tx = null) {
      const { key, ref } = vault;
      const id = ref.push().key;
      const meta = { name: file.name, size: file.size, time: Date.now(), tx };
      return {
        ['index/' + id]: await seal(key, 'meta/' + id, encoder.encode(JSON.stringify(meta))),
        ['data/' + id]: await seal(key, 'data/' + id, await file.arrayBuffer())
      };
    },

    async saveWithReceipt(id, value) {
      const changes = { ['transactions/' + id]: value };
      const files = await this.documentUpdates(this.pending, id);
      for (const [name, data] of Object.entries(files)) {
        changes['familyFiles/v1/' + vault.path + '/' + name] = data;
      }
      await firebase.database().ref().update(changes);
    },

    async uploadDocument(file) {
      this.fileBusy = true;
      try {
        await vault.ref.update(await this.documentUpdates(file));
      } catch { alert('העלאת הקובץ נכשלה. נסו שוב.'); }
      finally { this.fileBusy = false; }
    },

    async downloadDocument(doc) {
      this.fileBusy = true;
      try {
        const { key, ref } = vault;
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
        await vault.ref.update({ ['index/' + doc.id]: null, ['data/' + doc.id]: null });
      } catch { alert('מחיקת הקובץ נכשלה.'); }
      finally { this.fileBusy = false; }
    }
  };
})();
