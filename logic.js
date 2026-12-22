// Calculs du budget, sans interface. Tous les montants sont en centimes (entiers).
(function (root) {
  'use strict';

  // `role` d'une catégorie (absent = compte normalement) :
  //   dépense : 'epargne' = argent mis de côté, ni dépense ni reste.
  //   entrée  : 'livret' = solde d'un livret, affiché mais jamais additionné ; 'hors' = non compté.
  const DEFAULT_CATEGORIES = [
    ['logement', 'Logement', 'depense'], ['courses', 'Courses', 'depense'],
    ['transport', 'Transport', 'depense'], ['factures', 'Factures et abonnements', 'depense'],
    ['restaurants', 'Restaurants', 'depense'], ['loisirs', 'Loisirs', 'depense'],
    ['sante', 'Santé', 'depense'], ['vetements', 'Vêtements', 'depense'],
    ['epargne', 'Épargne', 'depense', 'epargne'], ['autres-depenses', 'Autres dépenses', 'depense'],
    ['salaire', 'Salaire', 'entree'], ['livrets', 'Livrets', 'entree', 'livret'],
    ['tickets-resto', 'Tickets-resto', 'entree', 'hors'], ['aides', 'Aides et remboursements', 'entree', 'hors'],
    ['autres-entrees', 'Autres entrées', 'entree', 'hors'],
  ];
  const FALLBACK = { depense: 'autres-depenses', entree: 'autres-entrees' };

  function emptyData() {
    return {
      version: 2,
      categories: DEFAULT_CATEGORIES.map(([id, name, type, role]) => (role ? { id, name, type, role } : { id, name, type })),
      operations: [],
      budgets: {},  // { categorie: [{ from: 'AAAA-MM', amount: centimes | null }] }
      ignored: {},  // { 'AAAA-MM': [serie, ...] } : récurrentes ignorées ce mois-là
    };
  }

  function isValidData(d) {
    return !!d && (d.version === 1 || d.version === 2) && Array.isArray(d.categories) && Array.isArray(d.operations)
      && !!d.budgets && typeof d.budgets === 'object' && !!d.ignored && typeof d.ignored === 'object'
      && d.operations.every(o => Number.isInteger(o.amount) && /^\d{4}-\d{2}-\d{2}$/.test(o.date));
  }

  // Version 1 -> 2 : ajoute les rôles, et sort livrets et tickets-resto des entrées déjà saisies.
  function migrate(d) {
    if (d.version !== 1) return false;
    DEFAULT_CATEGORIES.forEach(([id, name, type, role]) => {
      if (!role) return;
      const c = d.categories.find(x => x.id === id);
      if (c) c.role = role;
      else if (type === 'entree') d.categories.splice(d.categories.findIndex(x => x.id === FALLBACK.entree), 0, { id, name, type, role });
    });
    for (const o of d.operations) {
      if (o.type !== 'entree') continue;
      if (/^livret/i.test(o.label)) o.category = 'livrets';
      else if (/^tickets?\b/i.test(o.label)) o.category = 'tickets-resto';
    }
    d.version = 2;
    return true;
  }
  // Lit une sauvegarde JSON. Tout est contrôlé avant d'accepter : elle remplace les données en place.
  function readBackup(text) {
    let d;
    try { d = JSON.parse(text); } catch { throw new Error('ce n’est pas un fichier JSON lisible'); }
    if (d && d.version > 2 && Array.isArray(d.operations)) throw new Error('cette sauvegarde vient d’une version plus récente de Mon Budget');
    if (!isValidData(d)) throw new Error('ce n’est pas une sauvegarde de Mon Budget');
    const month = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m), type = t => t === 'depense' || t === 'entree';
    const types = new Map(d.categories.map(c => [c?.id, c?.type]));
    const ok = types.size === d.categories.length
      && d.categories.every(c => c && typeof c.id === 'string' && typeof c.name === 'string' && type(c.type))
      && Object.entries(FALLBACK).every(([t, id]) => types.get(id) === t)
      && d.operations.every(o => typeof o.id === 'string' && typeof o.label === 'string' && o.amount > 0 && types.get(o.category) === o.type
        && month(monthOf(o.date)) && dateInMonth(monthOf(o.date), Number(o.date.slice(8))) === o.date)
      && new Set(d.operations.map(o => o.id)).size === d.operations.length
      && Object.values(d.budgets).every(l => Array.isArray(l) && l.every(e => e && month(e.from) && (e.amount === null || (Number.isInteger(e.amount) && e.amount > 0))))
      && Object.values(d.ignored).every(Array.isArray);
    if (!ok) throw new Error('la sauvegarde est incomplète ou endommagée');
    migrate(d);
    return d;
  }
  function describe(d) {
    const months = d.operations.map(o => monthOf(o.date)).sort();
    return { operations: months.length, categories: d.categories.length, budgets: Object.keys(d.budgets).length, first: months[0] || null, last: months.at(-1) || null };
  }
  const roleOf = (data, id) => data.categories.find(c => c.id === id)?.role || '';

  // « 1 234,56 », « 12.5 », « 40 € » -> centimes ; null si ce n'est pas un montant positif.
  function parseAmount(text) {
    const s = String(text).replace(/[\s\u00a0\u202f€]/g, '').replace(',', '.');
    if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s)) return null;
    const cents = Math.round(parseFloat(s) * 100);
    return cents > 0 && cents <= 1e11 ? cents : null;
  }

  function euro(cents, opts = {}) {
    const whole = opts.round || (opts.auto && cents % 100 === 0);
    if (opts.round) cents = Math.round(cents / 100) * 100 || 0;
    return (cents / 100).toLocaleString('fr-FR', {
      style: 'currency', currency: 'EUR',
      minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
      signDisplay: opts.sign ? 'exceptZero' : 'auto',
    });
  }

  const amountInput = c => (c / 100).toFixed(c % 100 ? 2 : 0).replace('.', ',');
  const monthOf = date => date.slice(0, 7);
  function isoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function shiftMonth(month, n) {
    const [y, m] = month.split('-').map(Number);
    return isoDate(new Date(y, m - 1 + n, 1)).slice(0, 7);
  }
  function monthName(month, opts = { month: 'long', year: 'numeric' }) {
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', opts);
  }
  function dateInMonth(month, day) {
    const [y, m] = month.split('-').map(Number);
    return `${month}-${String(Math.min(day, new Date(y, m, 0).getDate())).padStart(2, '0')}`;
  }

  function budgetFor(data, categoryId, month) {
    let current = null;
    for (const e of data.budgets[categoryId] || []) if (e.from <= month) current = e.amount;
    return current;
  }
  // Vaut à partir de `month` : les mois passés gardent leur budget d'origine.
  function setBudget(data, categoryId, month, amount) {
    const list = (data.budgets[categoryId] || []).filter(e => e.from !== month);
    list.push({ from: month, amount });
    data.budgets[categoryId] = list.sort((a, b) => (a.from < b.from ? -1 : 1));
  }

  function monthSummary(data, month) {
    const ops = data.operations.filter(o => monthOf(o.date) === month);
    const spent = {};
    const roles = Object.fromEntries(data.categories.map(c => [c.id, c.role || '']));
    let income = 0, expense = 0, saved = 0, livrets = null, excluded = 0;
    for (const o of ops) {
      const role = roles[o.category];
      if (o.type === 'entree') {
        if (role === 'livret') livrets = (livrets || 0) + o.amount;
        else if (role === 'hors') excluded += o.amount;
        else income += o.amount;
        continue;
      }
      if (role === 'epargne') saved += o.amount; else expense += o.amount;
      spent[o.category] = (spent[o.category] || 0) + o.amount;
    }
    let budgetTotal = 0, budgetSpent = 0, hasBudget = false;
    const categories = [], savings = [];
    for (const c of data.categories) {
      if (c.type !== 'depense') continue;
      const s = spent[c.id] || 0, b = budgetFor(data, c.id, month);
      if (c.role === 'epargne') { if (s || b !== null) savings.push({ id: c.id, name: c.name, spent: s, budget: b }); continue; }
      if (b !== null) { hasBudget = true; budgetTotal += b; budgetSpent += s; }
      if (s || b !== null) categories.push({ id: c.id, name: c.name, spent: s, budget: b, share: expense ? s / expense : 0 });
    }
    categories.sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name, 'fr'));
    return { month, count: ops.length, income, expense, saved, livrets, excluded, balance: income - expense - saved, spent, categories, savings, hasBudget, budgetTotal, budgetLeft: budgetTotal - budgetSpent };
  }

  function yearSummary(data, year) {
    const months = Array.from({ length: 12 }, (_, i) => monthSummary(data, `${year}-${String(i + 1).padStart(2, '0')}`));
    const active = months.filter(m => m.count).length;
    const income = months.reduce((t, m) => t + m.income, 0);
    const expense = months.reduce((t, m) => t + m.expense, 0);
    const saved = months.reduce((t, m) => t + m.saved, 0);
    const livrets = months.findLast(m => m.livrets !== null)?.livrets ?? null;  // un solde : le dernier connu, pas une somme
    const byCat = data.categories.filter(c => c.type === 'depense' && c.role !== 'epargne').map(c => {
      const total = months.reduce((t, m) => t + (m.spent[c.id] || 0), 0);
      return { id: c.id, name: c.name, total, average: active ? Math.round(total / active) : 0, share: expense ? total / expense : 0 };
    }).filter(c => c.total).sort((a, b) => b.total - a.total);
    return { year, months, active, income, expense, saved, livrets, balance: income - expense - saved, categories: byCat };
  }

  // Moyenne des dépenses d'une catégorie sur les 3 mois précédents qui contiennent des opérations.
  function recentAverage(data, categoryId, month) {
    let total = 0, n = 0;
    for (let i = 1; i <= 3; i++) {
      const s = monthSummary(data, shiftMonth(month, -i));
      if (!s.count) continue;
      n++;
      total += s.spent[categoryId] || 0;
    }
    return n ? Math.round(total / n) : null;
  }

  function missingRecurring(data, month) {
    const prev = shiftMonth(month, -1);
    const skip = new Set(data.ignored[month] || []);
    for (const o of data.operations) if (o.serie && monthOf(o.date) === month) skip.add(o.serie);
    return data.operations.filter(o => o.serie && monthOf(o.date) === prev && !skip.has(o.serie));
  }
  function copyToMonth(op, month, id) {
    return { ...op, id, date: dateInMonth(month, op.day || Number(op.date.slice(8))) };
  }

  function removeCategory(data, id) {
    const cat = data.categories.find(c => c.id === id);
    if (!cat || id === FALLBACK[cat.type]) return;
    for (const o of data.operations) if (o.category === id) o.category = FALLBACK[cat.type];
    delete data.budgets[id];
    data.categories = data.categories.filter(c => c.id !== id);
  }

  function toCSV(data, year) {
    const names = Object.fromEntries(data.categories.map(c => [c.id, c.name]));
    const kind = o => ({ epargne: 'Épargne', livret: 'Solde de livret', hors: 'Non compté' })[roleOf(data, o.category)] || (o.type === 'entree' ? 'Entrée' : 'Dépense');
    const cell = v => {
      let s = String(v);
      if (/^[=+\-@\t]/.test(s)) s = "'" + s;  // évite qu'Excel l'exécute comme une formule
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = data.operations.filter(o => o.date.startsWith(year + '-'))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map(o => [o.date.split('-').reverse().join('/'), kind(o), cell(names[o.category] || ''), cell(o.label),
        (o.type === 'entree' ? '' : '-') + (o.amount / 100).toFixed(2).replace('.', ',')].join(';'));
    return '\ufeff' + ['Date;Type;Catégorie;Libellé;Montant', ...rows].join('\r\n') + '\r\n';
  }

  function niceScale(max, ticks = 4) {
    if (max <= 0) return [0];
    const raw = max / ticks, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find(k => k * mag >= raw) * mag;
    const out = [];
    for (let v = 0; v < max + step; v += step) out.push(v);
    return out;
  }

  const api = { FALLBACK, emptyData, isValidData, migrate, readBackup, describe, roleOf, parseAmount, euro, amountInput, monthOf, isoDate, shiftMonth, monthName, dateInMonth,
    budgetFor, setBudget, monthSummary, yearSummary, recentAverage, missingRecurring, copyToMonth, removeCategory, toCSV, niceScale };
  if (typeof module !== 'undefined') module.exports = api; else root.Budget = api;
})(this);
