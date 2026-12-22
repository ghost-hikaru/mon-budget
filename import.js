// Import du « Planificateur budget » (.xlsx) : une feuille par mois nommée MMAA, avec des blocs CATEGORIE | MONTANT.
(function (root) {
  'use strict';
  const B = typeof module !== 'undefined' ? require('./logic.js') : root.Budget;
  const norm = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  function sheetMonth(name) {
    const m = /^(0[1-9]|1[0-2])[-_ .]?(?:20)?(\d{2})$/.exec(name.trim());
    return m ? `20${m[2]}-${m[1]}` : null;
  }

  /* ---------- Lecture du fichier (zip + XML) ---------- */
  async function unzip(buffer) {
    const view = new DataView(buffer), bytes = new Uint8Array(buffer);
    let end = buffer.byteLength - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('ce n’est pas un fichier .xlsx. S’il s’agit d’un ancien .xls, enregistrez-le d’abord en .xlsx dans Excel');
    const files = new Map();
    let p = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      if (view.getUint32(p, true) !== 0x02014b50) throw new Error('le fichier est endommagé');
      const nameLen = view.getUint16(p + 28, true);
      files.set(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)),
        { method: view.getUint16(p + 10, true), size: view.getUint32(p + 20, true), at: view.getUint32(p + 42, true) });
      p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    }
    return async name => {
      const f = files.get(name);
      if (!f) return null;
      const start = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true);
      const raw = bytes.subarray(start, start + f.size);
      if (f.method === 0) return new TextDecoder().decode(raw);
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }

  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  const textOf = node => all(node, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  function colNumber(ref) { let n = 0; for (const c of ref.replace(/\d/g, '')) n = n * 26 + c.charCodeAt(0) - 64; return n; }
  function colName(n) { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }

  // -> [{ name, rows: Map(ligne -> Map(colonne -> nombre | texte)) }] ; seules les feuilles de mois sont lues.
  async function readXlsx(buffer) {
    const read = await unzip(buffer);
    const xml = async name => { const t = await read(name); return t === null ? null : new DOMParser().parseFromString(t, 'application/xml'); };
    const book = await xml('xl/workbook.xml'), rels = await xml('xl/_rels/workbook.xml.rels');
    if (!book || !rels) throw new Error('ce n’est pas un classeur Excel');
    const shared = await xml('xl/sharedStrings.xml');
    const strings = shared ? all(shared, 'si').map(textOf) : [];
    const targets = Object.fromEntries(all(rels, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const sheets = [];
    for (const s of all(book, 'sheet')) {
      const sheet = { name: s.getAttribute('name'), rows: new Map() };
      sheets.push(sheet);
      if (!sheetMonth(sheet.name)) continue;
      const id = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const target = targets[id] || '';
      const doc = await xml(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
      if (!doc) continue;
      for (const c of all(doc, 'c')) {
        const type = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent;
        let value;
        if (type === 'inlineStr') value = textOf(c);
        else if (v === undefined || v === '' || type === 'e' || type === 'b') continue;
        else value = type === 's' ? strings[+v] : type === 'str' ? v : Number(v);
        if (value === '' || value === undefined) continue;
        const ref = c.getAttribute('r'), row = +ref.replace(/\D/g, '');
        if (!sheet.rows.has(row)) sheet.rows.set(row, new Map());
        sheet.rows.get(row).set(colNumber(ref), value);
      }
    }
    return sheets;
  }

  /* ---------- Interprétation ---------- */
  // Un mois : lignes reconnues, montants sans nom (`doubts`) et montants illisibles (`unread`).
  function parseSheet(sheet) {
    const month = sheetMonth(sheet.name), lines = [], doubts = [], unread = [], textAmounts = [];
    let blocks = 0;
    const get = (r, c) => sheet.rows.get(r)?.get(c);
    const last = Math.max(0, ...sheet.rows.keys());
    for (const [r, cols] of sheet.rows) for (const [c, v] of cols) {
      if (norm(v) !== 'categorie' || norm(get(r, c + 1) ?? '') !== 'montant') continue;
      blocks++;
      let group = '';
      for (let up = r - 1; up >= Math.max(1, r - 4) && !group; up--) if (typeof get(up, c) === 'string') group = get(up, c).trim();
      const type = norm(group).startsWith('revenu') ? 'entree' : 'depense';
      for (let row = r + 1; row <= last; row++) {
        const name = get(row, c), raw = get(row, c + 1);
        const label = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
        const named = /[\p{L}\p{N}]/u.test(label);
        const value = raw === undefined && typeof name === 'number' ? name : raw;
        if (value === undefined || value === 0) continue;
        const cell = colName(raw === undefined ? c : c + 1) + row;
        const amount = typeof value === 'number' ? (value > 0 ? Math.round(value * 100) : null) : B.parseAmount(value);
        if (!amount) {
          if (/[1-9]/.test(value)) unread.push({ cell, label, value: String(value) });
          continue;
        }
        const line = { type, group, label, amount, cell };
        if (!named) doubts.push({ ...line, label: `Sans nom (${cell})` });
        else { lines.push(line); if (typeof value === 'string') textAmounts.push(line); }
      }
    }
    return { month, sheet: sheet.name, blocks, lines, doubts, unread, textAmounts };
  }

  function parseWorkbook(sheets) {
    return sheets.filter(s => sheetMonth(s.name)).map(parseSheet).filter(m => m.blocks);
  }

  // Du plus précis au plus général : la première règle qui correspond l'emporte.
  const RULES = {
    entree: [['salaire', /salaire|\bpaie\b/], ['livrets', /^livret/], ['tickets-resto', /ticket/], ['aides', /rembours|allocation|\bcaf\b|\baides?\b/]],
    depense: [
      ['sante', /sante|medecin|pharmacie|dentiste|coif+eur|\bsoins?\b/],
      ['logement', /immobilier|loyer|taxe fonciere|habitation|chauffage|dechets|entretien maison/],
      ['transport', /transport|essence|voiture|\bauto\b|parking|peage|controle technique|\btrain\b|\bavion\b|aeroport|suica|shinkansen|carte avantage/],
      ['factures', /\bedf\b|\beau\b|internet|telephone|canal ?\+|netflix|spotify|amazon prime|twitter|banque|\bovh\b|abonnement/],
      ['restaurants', /\brestos?\b|restaurant|repas/],
      ['courses', /alimentaire|\bcourses\b|supermarche|konbini/],
      ['loisirs', /sorties?|loisirs?|cinema|\bjeux?\b|\bski\b|snowworld|klook|\bmatch\b|vacances|airbnb|wan[kj]ul|licence|\bsemi\b/],
      ['vetements', /vetement|chaussure|maillot|uni[qc]lo|adidas|sandale/],
    ],
  };
  const lineKey = l => [l.type, norm(l.group), norm(l.label)].join('|');

  // Priorité : choix fait lors d'un import précédent, puis catégorie du même nom, puis règles.
  function guessCategory(data, line) {
    const exists = id => data.categories.some(c => c.id === id && c.type === line.type);
    const before = data.operations.findLast(o => o.origin === 'import' && o.importKey === lineKey(line));
    if (before && before.type === line.type && exists(before.category)) return before.category;
    const same = data.categories.find(c => c.type === line.type && norm(c.name) === norm(line.label));
    if (same) return same.id;
    if (/^epargne/.test(norm(line.group)) && exists('epargne')) return 'epargne';
    const rule = RULES[line.type].find(([id, re]) => re.test(norm(line.label)) && exists(id));
    return rule ? rule[0] : B.FALLBACK[line.type];
  }

  // Ajoute les mois choisis. Un mois déjà importé est remplacé ; les saisies manuelles ne sont jamais touchées.
  // `target(line)` rend un identifiant de catégorie, ou « new:Nom » pour la créer.
  function applyImport(data, months, target, newId) {
    const replaced = new Set(months.map(m => m.month));
    const old = data.operations.filter(o => o.origin === 'import' && replaced.has(B.monthOf(o.date)));
    // Une ligne renommée dans l'application garde son nouveau nom.
    const names = new Map();
    for (const o of [...data.operations].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) if (o.importKey) names.set(o.importKey, o.label);
    const labelOf = l => { const n = names.get(lineKey(l)); return n && norm(n) !== norm(l.label) ? n : l.label; };
    data.operations = data.operations.filter(o => !old.includes(o));
    // Même ligne qu'avant : on garde son identité, donc ses liens (remboursement, projet, série).
    const take = (month, key, amount) => {
      const same = o => B.monthOf(o.date) === month && o.importKey === key;
      let i = old.findIndex(o => same(o) && o.amount === amount);
      if (i < 0) i = old.findIndex(same);
      if (i < 0) return {};
      const { id, serie, day, project, refunds } = old.splice(i, 1)[0];
      return Object.fromEntries(Object.entries({ id, serie, day, project, refunds }).filter(([, v]) => v !== undefined));
    };
    let count = 0;
    for (const m of months) for (const l of m.lines) {
      let category = target(l);
      if (category.startsWith('new:')) {
        const name = category.slice(4);
        let c = data.categories.find(x => x.type === l.type && norm(x.name) === norm(name));
        if (!c) {
          c = { id: newId(), name, type: l.type };
          data.categories.splice(data.categories.findIndex(x => x.id === B.FALLBACK[l.type]), 0, c);
        }
        category = c.id;
      }
      data.operations.push({ id: newId(), type: l.type, amount: l.amount, label: labelOf(l), category, date: m.month + '-01', origin: 'import', importKey: lineKey(l), ...take(m.month, lineKey(l), l.amount) });
      count++;
    }
    if (data.projects) B.cleanLinks(data);
    return count;
  }

  // Catégorie probable pendant la saisie : même libellé, puis règles, puis un mot en commun. null si rien ne ressort.
  function guessFromLabel(data, type, label) {
    const text = norm(label), words = text.split(/[^a-z0-9]+/).filter(w => w.length > 3);
    if (text.length < 2) return null;
    const exists = id => data.categories.some(c => c.id === id && c.type === type);
    const past = data.operations.filter(o => o.type === type && o.category !== B.FALLBACK[type]).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return past.find(o => norm(o.label) === text)?.category
      || data.categories.find(c => c.type === type && norm(c.name) === text)?.id
      || RULES[type].find(([id, re]) => re.test(text) && exists(id))?.[0]
      || past.find(o => norm(o.label).split(/[^a-z0-9]+/).some(w => words.includes(w)))?.category || null;
  }

  const api = { sheetMonth, readXlsx, parseSheet, parseWorkbook, guessCategory, guessFromLabel, lineKey, applyImport };
  if (typeof module !== 'undefined') module.exports = api; else root.BudgetImport = api;
})(this);
