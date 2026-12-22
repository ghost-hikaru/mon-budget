'use strict';
const B = window.Budget, I = window.BudgetImport;
const $ = id => document.getElementById(id);
const native = window.webkit?.messageHandlers?.budget;   // présent dans l'app Mac, absent dans un navigateur

const store = {
  load: async () => native ? await native.postMessage({ action: 'load' }) : localStorage.getItem('mon-budget'),
  save: async text => { if (native) await native.postMessage({ action: 'save', text }); else localStorage.setItem('mon-budget', text); },
  // Copie de sécurité avant de remplacer toutes les données.
  snapshot: async () => { if (native) await native.postMessage({ action: 'snapshot' }); else localStorage.setItem('mon-budget-avant', localStorage.getItem('mon-budget') || ''); },
  exportFile: async (name, text) => {
    if (native) return native.postMessage({ action: 'export', name, text });
    // iPhone : la feuille de partage permet « Enregistrer dans Fichiers », AirDrop, etc.
    const file = new File([text], name, { type: name.endsWith('.json') ? 'application/json' : 'text/csv' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; }
      catch (e) { if (e.name === 'AbortError') return false; throw e; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = name; a.click();
    return true;
  },
};

let data = null;
const today = () => B.isoDate(new Date());
const newId = () => crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
const state = { view: 'mois', month: B.monthOf(today()), search: '', editing: null, draft: null, formError: '' };

// Crée un élément ; le texte passe toujours par des nœuds texte, jamais par du HTML.
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

function showError(text) { $('error').textContent = text; $('error').hidden = false; }
async function save() {
  try { await store.save(JSON.stringify(data, null, 1)); $('error').hidden = true; }
  catch (e) { showError(`Vos dernières modifications ne sont pas enregistrées : ${e.message || e}`); }
}
function commit() { save(); render(); }

let toastTimer;
function toast(text, action, fn) {
  text = text.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»');
  $('toast').replaceChildren(text, action ? h('button', { onclick: () => { $('toast').hidden = true; fn(); } }, action) : '');
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, action ? 8000 : 3000);
}
// Annulation : remet les données telles qu'elles étaient avant la dernière action.
function undoable(text, change, before = JSON.stringify(data)) {
  change(); commit();
  const after = JSON.stringify(data);
  toast(text, 'Annuler', () => {
    if (JSON.stringify(data) !== after) return toast('Impossible d’annuler : d’autres modifications ont été faites depuis.');
    data = JSON.parse(before); commit();
  });
}

function tip(event, title, rows) {
  const t = $('tip');
  t.replaceChildren(h('div', { class: 't' }, title), ...rows.map(([color, value, label]) => h('div', {}, color && h('i', { style: { background: color } }), h('strong', {}, value), label)));
  t.hidden = false;
  const r = event.currentTarget.getBoundingClientRect();
  const x = event.clientX || r.left + r.width / 2, y = event.clientY || r.top;
  t.style.left = Math.min(x + 14, innerWidth - t.offsetWidth - 8) + 'px';
  t.style.top = Math.max(8, y - t.offsetHeight - 12) + 'px';
}
const hideTip = () => { $('tip').hidden = true; };

/* ---------- Mois ---------- */
function freshDraft() {
  const now = today();
  return { type: 'depense', amount: '', label: '', category: '', date: B.monthOf(now) === state.month ? now : state.month + '-01', repeat: false };
}
const catsOf = type => data.categories.filter(c => c.type === type);
const ROLE_NOTE = { livret: 'solde de livret', hors: 'non compté' };
const roleNote = id => ROLE_NOTE[B.roleOf(data, id)];
const catName = id => data.categories.find(c => c.id === id)?.name || 'Sans catégorie';

function entryForm() {
  const d = state.draft ||= freshDraft();
  const cats = catsOf(d.type);
  if (!cats.some(c => c.id === d.category)) d.category = (!d.touched && I.guessFromLabel(data, d.type, d.label)) || cats[0].id;
  const typeBtn = (type, text) => h('button', { type: 'button', 'aria-pressed': String(d.type === type), onclick: () => { d.type = type; d.touched = false; render(); $('amount').focus(); } }, text);
  const repeat = h('input', { type: 'checkbox', onchange: e => { d.repeat = e.target.checked; } });
  repeat.checked = d.repeat;
  return h('section', {},
    h('h2', {}, state.editing ? 'Modifier l’opération' : 'Nouvelle opération'),
    h('form', { class: 'entry', novalidate: true, onsubmit: submitEntry },
      h('div', { class: 'switch', role: 'group', 'aria-label': 'Type' }, typeBtn('depense', 'Dépense'), typeBtn('entree', 'Entrée')),
      h('label', {}, 'Montant (€)', h('input', { id: 'amount', inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off', value: d.amount, 'aria-invalid': state.formError ? 'true' : null, oninput: e => { d.amount = e.target.value; } })),
      h('label', {}, 'Libellé', h('input', { id: 'label', placeholder: d.type === 'depense' ? 'Ex. : supermarché' : 'Ex. : salaire', maxlength: 120, autocomplete: 'off', value: d.label, oninput: e => { d.label = e.target.value; guessCategory(d); } })),
      h('label', {}, 'Catégorie', (() => {
        const s = h('select', { id: 'category', onchange: e => { d.category = e.target.value; d.touched = true; render(); if (!phone.matches) $('category').focus(); } }, cats.map(c => h('option', { value: c.id }, c.name + (roleNote(c.id) ? ` (${roleNote(c.id)})` : ''))));
        s.value = d.category; return s;
      })()),
      h('label', {}, 'Date', h('input', { id: 'date', type: 'date', value: d.date, onchange: e => { d.date = e.target.value; } })),
      entryExtras(d),
      h('div', { class: 'foot' },
        h('label', {}, repeat, 'Revient chaque mois'),
        state.formError && h('span', { class: 'formerror', role: 'alert' }, state.formError),
        state.editing && h('button', { type: 'button', onclick: stopEditing }, 'Annuler'),
        h('button', { class: 'primary' }, state.editing ? 'Enregistrer' : 'Ajouter'))));
}
// Quitte la saisie : retour à la fiche d'où l'on venait, sinon au mois.
function leaveEntry() { state.view = 'mois'; if (state.returnTo) { state.fiche = state.returnTo; state.view = 'fiche'; state.returnTo = null; } }
function stopEditing() { if (state.view === 'saisie') leaveEntry(); state.editing = null; state.draft = null; state.formError = ''; render(); }

function submitEntry(event) {
  event.preventDefault();
  const d = state.draft, amount = B.parseAmount(d.amount);
  state.formError = amount === null ? 'Indiquez un montant, par exemple 24,90.' : !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? 'Indiquez une date.' : '';
  if (state.formError) { render(); $(amount === null ? 'amount' : 'date').focus(); return; }
  const old = state.editing && data.operations.find(o => o.id === state.editing);
  const op = { id: old?.id || newId(), type: d.type, amount, label: d.label.trim() || catName(d.category), category: d.category, date: d.date };
  if (old?.origin) { op.origin = old.origin; op.importKey = old.importKey; }
  if (d.repeat) { op.serie = old?.serie || newId(); op.day = old?.serie && old.date === d.date && old.day ? old.day : Number(d.date.slice(8)); }
  if (d.repeat && old?.serie && B.norm(old.label) !== B.norm(op.label)) data.notFixed.push(B.fixedKey(old));   // l'ancien nom ne doit pas être proposé à nouveau
  if (!d.repeat && old?.serie) B.stopSerie(data, old.serie);   // décoché : ne plus le proposer
  if (d.project && op.type === 'depense') op.project = d.project;
  if (d.refunds && op.type === 'entree') op.refunds = d.refunds;
  if (old) data.operations[data.operations.indexOf(old)] = op; else data.operations.push(op);
  B.cleanLinks(data);
  const month = B.monthOf(op.date);
  state.editing = null;
  state.draft = { ...freshDraft(), type: d.type, category: d.category, date: old ? freshDraft().date : d.date };
  if (state.view === 'saisie') { leaveEntry(); state.draft = null; }
  commit();
  $('amount')?.focus();
  if (month !== state.month) toast(`Enregistré en ${B.monthName(month)}.`, 'Voir', () => goTo(month));
  else toast(old ? 'Opération modifiée.' : 'Opération ajoutée.');
}

function figure(label, value, note, cls = '', noteCls = '') {
  return h('div', { class: cls }, h('dt', {}, label), h('dd', { class: 'value' }, value), h('dd', { class: 'note ' + noteCls }, note || ''));
}

function ignoreRecurring(ops) {
  undoable('Opérations ignorées pour ce mois.', () => { (data.ignored[state.month] ||= []).push(...ops.map(o => o.serie)); });
}
function addRecurring(ops) {
  undoable(ops.length > 1 ? `${ops.length} opérations ajoutées.` : 'Opération ajoutée.', () => { data.operations.push(...ops.map(o => B.copyToMonth(o, state.month, newId()))); });
}

function monthView() {
  const s = B.monthSummary(data, state.month), prevMonth = B.shiftMonth(state.month, -1), p = B.monthSummary(data, prevMonth);
  const versus = (now, before) => p.count ? `${B.euro(now - before, { sign: true, auto: true })} par rapport à ${B.monthName(prevMonth, { month: 'long' })}` : '';
  return [
    h('dl', { class: 'figures', style: { margin: 0 } },
      figure('Solde du mois', B.euro(s.balance), s.balance < 0 ? '▼ Dépenses et épargne dépassent les entrées' : versus(s.balance, p.balance), 'hero', s.balance < 0 ? 'bad' : ''),
      figure('Entrées', B.euro(s.income), versus(s.income, p.income)),
      figure('Dépenses', B.euro(s.expense), versus(s.expense, p.expense)),
      figure('Épargne versée', B.euro(s.saved), s.livrets !== null ? `Livrets : ${B.euro(s.livrets, { auto: true })}` : ''),
      s.hasBudget
        ? figure(s.budgetLeft < 0 ? 'Budget dépassé de' : 'Reste du budget', B.euro(Math.abs(s.budgetLeft)), `sur ${B.euro(s.budgetTotal, { auto: true })} prévus`, '', s.budgetLeft < 0 ? 'bad' : '')
        : figure('Reste du budget', '–', 'Aucun budget défini')),
    dailyLine(),
    monthNotice(),
    entryForm(),
    h('div', { class: 'columns' }, operationsSection(), categoriesSection(s)),
  ];
}

function operationsSection() {
  const body = h('div', {});
  const fill = () => body.replaceChildren(operationsTable());
  return h('section', {},
    h('div', { class: 'head' }, h('h2', {}, 'Opérations'), data.operations.some(o => B.monthOf(o.date) === state.month) && h('button', { class: 'accent pushright', onclick: () => openFiche('mois') }, 'Classer en lot'),
      h('input', { type: 'search', placeholder: 'Rechercher', 'aria-label': 'Rechercher une opération', value: state.search, oninput: e => { state.search = e.target.value; fill(); } })),
    (fill(), body));
}
function startEdit(o) {
  state.editing = o.id; state.formError = '';
  state.draft = { type: o.type, amount: B.amountInput(o.amount), label: o.label, category: o.category, date: o.date, repeat: !!o.serie, project: o.project || '', refunds: o.refunds || '', touched: true };
  if (phone.matches) { setView('saisie'); return; }   // sans ouvrir le clavier d'office
  render(); scrollTo({ top: 0 }); $('amount').focus();
}
function removeOperation(o) {
  if (state.editing === o.id) { state.editing = null; state.draft = null; }
  undoable('Opération supprimée.', () => { data.operations = data.operations.filter(x => x.id !== o.id); B.cleanLinks(data); });
}
function findOperations() {
  const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const all = data.operations.filter(o => B.monthOf(o.date) === state.month);
  const q = norm(state.search.trim());
  const ops = all.filter(o => norm(o.label + ' ' + catName(o.category)).includes(q)).sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
  return { all, ops };
}
function operationsTable() {
  const { all, ops } = findOperations();
  if (!all.length) return h('p', { class: 'empty' }, 'Aucune opération ce mois-ci. Ajoutez votre première dépense ou entrée ci-dessus.');
  if (!ops.length) return h('p', { class: 'empty' }, 'Aucune opération ne correspond à cette recherche.');
  return h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Libellé'), h('th', { class: 'num' }, 'Montant'), h('th', { 'aria-label': 'Actions' }))),
    h('tbody', {}, ops.map(o => h('tr', { class: o.id === state.editing ? 'editing' : null },
      h('td', { class: 'sub' }, o.date.slice(8) + '/' + o.date.slice(5, 7)),
      h('td', { class: 'label' }, o.label, h('div', { class: 'sub' }, catName(o.category) + (opNote(o) ? ` · ${opNote(o)}` : '') + (o.serie ? ' · chaque mois' : ''))),
      h('td', { class: 'num' }, opAmount(o)),
      h('td', { class: 'actions' },
        h('button', { 'aria-label': `Modifier ${o.label}`, onclick: () => startEdit(o) }, 'Modifier'),
        h('button', { 'aria-label': `Supprimer ${o.label}`, onclick: () => removeOperation(o) }, 'Supprimer'))))));
}

function budgetStatus(c) {
  if (c.project) return ['', 'Projet, hors budgets'];
  if (c.budget === null) return ['', 'Pas de budget'];
  const left = c.budget - c.spent;
  if (left < 0) return ['bad', `▲ Dépassé de ${B.euro(-left)}`];
  if (left === 0) return ['', 'Budget atteint'];
  return ['', (c.spent >= c.budget * 0.8 ? '⚠ Presque atteint, reste ' : 'Reste ') + B.euro(left)];
}
function categoriesSection(s) {
  const max = Math.max(1, ...[...s.categories, ...s.savings].map(c => Math.max(c.spent, c.budget || 0)));
  return h('section', {},
    h('h2', {}, 'Dépenses par catégorie'),
    s.hasBudget && h('div', { class: 'key' },
      h('span', {}, h('i', { style: { background: 'var(--blue)' } }), 'Dépensé'),
      h('span', {}, h('i', { style: { background: 'var(--critical)' } }), 'Budget dépassé'),
      h('span', {}, h('i', { class: 'tick' }), 'Budget')),
    !s.categories.length && h('p', { class: 'empty' }, 'Vos dépenses apparaîtront ici, de la plus grosse à la plus petite.'),
    s.categories.map(c => {
      const [cls, text] = budgetStatus(c), over = c.budget !== null && c.spent > c.budget;
      return h('button', { class: 'cat', 'aria-label': `Détail de ${c.name}`, onclick: () => openRow(c) },
        h('div', { class: 'row' }, h('span', {}, c.name), h('strong', { class: 'amount' }, B.euro(c.spent))),
        h('div', { class: 'track' },
          h('div', { class: `fill ${over ? 'over' : ''} ${c.spent ? '' : 'none'}`, style: { width: c.spent / max * 100 + '%' } }),
          c.budget !== null && h('div', { class: 'mark', style: { left: c.budget / max * 100 + '%' } })),
        h('div', { class: 'row sub' }, h('span', { class: cls }, text), h('span', {}, `${Math.round(c.share * 100)} % des dépenses`)));
    }),
    s.savings.length > 0 && [h('h2', { style: { margin: '18px 0 4px' } }, 'Épargne'), s.savings.map(c => h('div', { class: 'cat' },
      h('div', { class: 'row' }, h('span', {}, c.name), h('strong', { class: 'amount' }, B.euro(c.spent))),
      h('div', { class: 'track' }, h('div', { class: 'fill saving' + (c.spent ? '' : ' none'), style: { width: c.spent / max * 100 + '%' } }),
        c.budget !== null && h('div', { class: 'mark', style: { left: c.budget / max * 100 + '%' } })),
      h('div', { class: 'row sub' }, c.budget === null ? 'Pas d’objectif' : c.spent >= c.budget ? '✓ Objectif atteint' : `Reste ${B.euro(c.budget - c.spent)} à mettre de côté`)))],
    !s.hasBudget && h('button', { style: { marginLeft: '-12px', color: 'var(--blue)' }, onclick: () => setView('budgets') }, 'Définir mes budgets'));
}

/* ---------- Budgets ---------- */
function budgetInput(c) {
  const b = B.budgetFor(data, c.id, state.month);
  return h('input', { class: 'boxed', inputmode: 'decimal', placeholder: 'Aucun', 'aria-label': `Budget ${c.name}`, value: b === null ? '' : B.amountInput(b),
              onchange: e => {
                const text = e.target.value.trim(), v = text === '' ? null : B.parseAmount(text);
                if (text !== '' && v === null) { e.target.setAttribute('aria-invalid', 'true'); toast('Montant non reconnu. Exemple : 250 ou 249,90.'); return; }
                e.target.removeAttribute('aria-invalid');
                if (v === B.budgetFor(data, c.id, state.month)) return;
                B.setBudget(data, c.id, state.month, v); save();
                $('budget-total').textContent = B.euro(B.monthSummary(data, state.month).budgetTotal);
              } });
}
function budgetsView() {
  const s = B.monthSummary(data, state.month);
  return [
    suggestSection(),
    h('section', { class: 'budgets' },
      h('h2', {}, 'Budget mensuel par catégorie'),
      h('p', { class: 'hint' }, `Un montant saisi ici s’applique à partir de ${B.monthName(state.month)} et aux mois suivants. Les mois précédents ne changent pas. Laissez vide pour ne pas fixer de budget. Pour l’épargne, c’est un objectif.`),
      h('table', { class: 'fold' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Catégorie'), h('th', { class: 'num' }, 'Moyenne des 3 derniers mois'), h('th', { class: 'num' }, 'Dépensé ce mois'), h('th', { class: 'num' }, 'Budget (€)'), h('th', { 'aria-label': 'Actions' }))),
        h('tbody', {}, catsOf('depense').map(c => {
          const avg = B.recentAverage(data, c.id, state.month);
          return h('tr', {}, h('td', {}, nameInput(c)),
            h('td', { class: 'num sub', 'data-l': 'Moyenne' }, avg === null ? '–' : B.euro(avg)),
            h('td', { class: 'num', 'data-l': 'Dépensé' }, B.euro(s.spent[c.id] || 0)),
            h('td', { class: 'num money' }, budgetInput(c)),
            h('td', { class: 'actions' }, deleteButton(c)));
        })),
        h('tfoot', {}, h('tr', {}, h('td', { class: 'full' }, 'Total hors épargne'), h('td'), h('td', { class: 'num', 'data-l': 'Dépensé' }, B.euro(s.expense)), h('td', { class: 'num money', id: 'budget-total', 'data-l': 'Budget' }, B.euro(s.budgetTotal)), h('td')))),
      addForm('depense', 'Nouvelle catégorie de dépense')),
    fixedSection(),
    h('section', { class: 'budgets' },
      h('h2', {}, 'Catégories d’entrées'),
      h('p', { class: 'hint' }, 'Seules les catégories « Compté » entrent dans vos entrées et votre solde. Un solde de livret est affiché à part et n’est jamais additionné d’un mois à l’autre.'),
      h('table', { class: 'fold' }, h('tbody', {}, catsOf('entree').map(c => h('tr', {}, h('td', {}, nameInput(c)), h('td', { class: 'full' }, roleSelect(c)), h('td', { class: 'actions' }, deleteButton(c)))))),
      addForm('entree', 'Nouvelle catégorie d’entrée')),
  ];
}
const nameTaken = (name, type, except) => data.categories.some(c => c.type === type && c.id !== except && c.name.toLowerCase() === name.toLowerCase());
function nameInput(c) {
  return h('input', { value: c.name, maxlength: 40, 'aria-label': `Nom de la catégorie ${c.name}`, onchange: e => {
    const name = e.target.value.trim();
    if (!name || nameTaken(name, c.type, c.id)) { e.target.value = c.name; toast(name ? 'Cette catégorie existe déjà.' : 'Le nom ne peut pas être vide.'); return; }
    c.name = name; save();
  } });
}
function roleSelect(c) {
  const s = h('select', { 'aria-label': `Prise en compte de ${c.name}`, onchange: e => { if (e.target.value) c.role = e.target.value; else delete c.role; save(); } },
    [['', 'Compté dans les entrées'], ['livret', 'Solde de livret'], ['hors', 'Non compté']].map(([v, t]) => h('option', { value: v }, t)));
  s.value = c.role || '';
  return s;
}
function deleteButton(c) {
  if (c.id === B.FALLBACK[c.type]) return null;
  return h('button', { 'aria-label': `Supprimer ${c.name}`, onclick: () => {
    const n = data.operations.filter(o => o.category === c.id).length;
    // Sinon ces montants changeraient de nature, par exemple un livret compté comme une entrée.
    if (n && c.role) return toast(`« ${c.name} » contient ${n} opération${n > 1 ? 's' : ''} : changez d’abord leur catégorie.`);
    undoable(`« ${c.name} » supprimée.` + (n ? ` ${n} opération${n > 1 ? 's' : ''} déplacée${n > 1 ? 's' : ''} vers « ${catName(B.FALLBACK[c.type])} ».` : ''), () => B.removeCategory(data, c.id));
  } }, 'Supprimer');
}
function addForm(type, label) {
  const input = h('input', { placeholder: label, 'aria-label': label, maxlength: 40 });
  return h('form', { class: 'add', onsubmit: e => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    if (nameTaken(name, type)) return toast('Cette catégorie existe déjà.');
    const at = data.categories.findIndex(c => c.id === B.FALLBACK[type]);
    data.categories.splice(at, 0, { id: newId(), name, type });
    commit();
  } }, input, h('button', { class: 'primary' }, 'Ajouter'));
}

/* ---------- Année ---------- */
function yearView() {
  const y = B.yearSummary(data, state.month.slice(0, 4));
  if (!y.active) return [h('section', {}, h('p', { class: 'empty' }, `Aucune opération en ${y.year}. L’évolution mois par mois s’affichera ici.`))];
  const ticks = B.niceScale(Math.max(...y.months.map(m => Math.max(m.income, m.expense, m.saved))) / 100), top = ticks.at(-1);
  const pct = v => v / top * 100 + '%';
  const avg = v => B.euro(Math.round(v / y.active));
  return [
    h('dl', { class: 'figures', style: { margin: 0 } },
      figure(`Solde de l’année ${y.year}`, B.euro(y.balance), `sur ${y.active} mois renseigné${y.active > 1 ? 's' : ''}`, 'hero'),
      figure('Entrées', B.euro(y.income), `${avg(y.income)} par mois`),
      figure('Dépenses', B.euro(y.expense), `${avg(y.expense - y.projects)} par mois${y.projects ? ' hors projets' : ''}`),
      figure('Épargne versée', B.euro(y.saved), y.income > 0 ? `${Math.round(y.saved / y.income * 100)} % des entrées` : ''),
      figure('Livrets', y.livrets === null ? '–' : B.euro(y.livrets), 'dernier solde connu')),
    h('section', {},
      h('div', { class: 'head' }, h('h2', {}, 'Entrées, dépenses et épargne par mois'),
        h('div', { class: 'key' }, h('span', {}, h('i', { style: { background: 'var(--blue)' } }), 'Entrées'), h('span', {}, h('i', { style: { background: 'var(--orange)' } }), 'Dépenses'), h('span', {}, h('i', { style: { background: 'var(--aqua)' } }), 'Épargne'))),
      h('div', { class: 'chart' },
        h('div', { class: 'axis' }, ticks.map(t => h('span', { style: { bottom: pct(t) } }, t.toLocaleString('fr-FR') + ' €'))),
        h('div', { class: 'plot' },
          ticks.map(t => h('div', { class: 'grid' + (t ? '' : ' base'), style: { bottom: pct(t) } })),
          y.months.map(m => {
            const show = e => tip(e, B.monthName(m.month), [['var(--blue)', B.euro(m.income), 'Entrées'], ['var(--orange)', B.euro(m.expense), 'Dépenses'], ['var(--aqua)', B.euro(m.saved), 'Épargne'], [null, B.euro(m.balance, { sign: true }), 'Solde']]);
            return h('button', { class: 'month', 'aria-label': `${B.monthName(m.month)} : entrées ${B.euro(m.income)}, dépenses ${B.euro(m.expense)}, épargne ${B.euro(m.saved)}`, onpointermove: show, onfocus: show, onpointerleave: hideTip, onblur: hideTip, onclick: () => goTo(m.month) },
              h('i', { style: { background: 'var(--blue)', height: pct(m.income / 100) } }), h('i', { style: { background: 'var(--orange)', height: pct(m.expense / 100) } }), h('i', { style: { background: 'var(--aqua)', height: pct(m.saved / 100) } }));
          })),
        h('div', { class: 'months' }, y.months.map(m => h('span', {}, B.monthName(m.month, { month: 'short' })))))),
    h('div', { class: 'columns' },
      h('section', {},
        h('div', { class: 'head' }, h('h2', {}, 'Détail par mois'), h('button', { onclick: exportYear }, 'Exporter pour Excel')),
        h('div', { class: 'scroll' }, h('table', { class: 'fold months3' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Mois'), ['Entrées', 'Dépenses', 'Épargne', 'Solde', 'Livrets'].map(t => h('th', { class: 'num' }, t)))),
          h('tbody', {}, y.months.filter(m => m.count).map(m => h('tr', {},
            h('td', {}, h('button', { class: 'link', onclick: () => goTo(m.month) }, B.monthName(m.month, { month: 'long' }))),
            h('td', { class: 'num', 'data-l': 'Entrées' }, B.euro(m.income)), h('td', { class: 'num', 'data-l': 'Dépenses' }, B.euro(m.expense)), h('td', { class: 'num', 'data-l': 'Épargne' }, B.euro(m.saved)),
            h('td', { class: 'num top' + (m.balance < 0 ? ' bad' : '') }, B.euro(m.balance, { sign: true })), h('td', { class: 'num sub', 'data-l': 'Livrets' }, m.livrets === null ? '–' : B.euro(m.livrets))))),
          h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), h('td', { class: 'num', 'data-l': 'Entrées' }, B.euro(y.income)), h('td', { class: 'num', 'data-l': 'Dépenses' }, B.euro(y.expense)), h('td', { class: 'num', 'data-l': 'Épargne' }, B.euro(y.saved)), h('td', { class: 'num top' }, B.euro(y.balance, { sign: true })), h('td')))))),
      h('section', {}, h('h2', {}, 'Où part l’argent'),
        !y.categories.length ? h('p', { class: 'empty' }, 'Aucune dépense cette année.') :
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Catégorie'), ['Par mois', 'Total', 'Part'].map(t => h('th', { class: 'num' }, t)))),
          h('tbody', {}, y.categories.map(c => h('tr', {}, h('td', { class: 'label' }, h('button', { class: 'link', 'aria-label': `Détail de ${c.name}`, onclick: () => openRow(c) }, c.name)), h('td', { class: 'num sub' }, c.project ? 'projet' : B.euro(c.average)), h('td', { class: 'num' }, B.euro(c.total)), h('td', { class: 'num sub' }, Math.round(c.share * 100) + ' %'))))))),
    projectsSection(),
  ];
}
async function exportYear() {
  const year = state.month.slice(0, 4);
  try { if (await store.exportFile(`budget-${year}.csv`, B.toCSV(data, year))) toast('Fichier exporté.'); }
  catch (e) { toast(`L’export a échoué : ${e.message || e}`); }
}

/* ---------- Import Excel ---------- */
async function importFiles(files) {
  const months = [], ignored = [];
  for (const f of files) {
    try {
      const found = I.parseWorkbook(await I.readXlsx(await f.arrayBuffer()));
      if (!found.length) throw new Error('aucune feuille de mois reconnue. Les feuilles doivent s’appeler 0126, 0226… et contenir des colonnes CATEGORIE et MONTANT');
      months.push(...found.filter(m => m.lines.length || m.doubts.length));
    } catch (e) { ignored.push(`${f.name} : ${e.message || e}.`); }
  }
  months.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  const seen = new Set();
  for (const m of months) {
    m.already = data.operations.filter(o => o.origin === 'import' && B.monthOf(o.date) === m.month).length;
    m.manual = data.operations.filter(o => o.origin !== 'import' && B.monthOf(o.date) === m.month).length;
    m.duplicate = seen.has(m.month);
    m.selected = !m.already && !m.duplicate;
    seen.add(m.month);
  }
  state.import = { months, ignored, mode: 'app', targets: new Map() };
  setView('import');
}
const importLines = m => [...m.lines, ...m.doubts.filter(d => d.keep)];
function importTarget(line) {
  const imp = state.import, key = I.lineKey(line);
  if (!imp.targets.has(key)) {
    const id = I.guessCategory(data, line);
    imp.targets.set(key, imp.mode === 'groups' && line.type === 'depense' && id !== 'epargne' && line.group ? 'new:' + line.group : id);
  }
  return imp.targets.get(key);
}

function importView() {
  const imp = state.import, chosen = imp.months.filter(m => m.selected);
  const cancelButton = () => h('button', { onclick: () => setView('mois') }, 'Annuler');
  const problems = imp.ignored.length > 0 && h('section', {}, h('h2', {}, 'Fichiers non lus'), h('ul', {}, imp.ignored.map(t => h('li', {}, t))));
  if (!imp.months.length) return [h('div', { class: 'import' }, problems || h('p', { class: 'empty' }, 'Ce fichier ne contient aucun montant.'), h('div', { class: 'bar', style: { marginTop: '16px' } }, cancelButton()))];

  // Même calcul que le reste de l'application, sur le mois tel qu'il serait importé.
  const preview = m => B.monthSummary({ ...data, budgets: {}, operations: importLines(m).map(l => ({ ...l, category: importTarget(l), date: m.month + '-01' })) }, m.month);
  const check = (checked, onchange, label, text) => { const i = h('input', { type: 'checkbox', onchange, 'aria-label': label }); i.checked = checked; return h('label', { class: 'pick' }, i, text); };
  const note = m => [
    m.already && `Déjà importé : sera remplacé si vous le cochez`, m.duplicate && 'Présent plusieurs fois dans les fichiers choisis',
    m.manual && `${m.manual} saisie${m.manual > 1 ? 's' : ''} manuelle${m.manual > 1 ? 's' : ''} conservée${m.manual > 1 ? 's' : ''}`].filter(Boolean).join(' · ');

  const lines = new Map();
  for (const m of chosen) for (const l of importLines(m)) {
    const k = I.lineKey(l), e = lines.get(k) || { line: l, total: 0, count: 0 };
    e.total += l.amount; e.count++; lines.set(k, e);
  }
  const fallback = e => importTarget(e.line) === B.FALLBACK[e.line.type];
  imp.order ||= new Map();
  // L'ordre reste fixe pendant qu'on corrige : ce qui est à classer d'abord, puis par montant.
  [...lines].sort(([, a], [, b]) => fallback(b) - fallback(a) || b.total - a.total).forEach(([k]) => { if (!imp.order.has(k)) imp.order.set(k, imp.order.size); });
  const sorted = [...lines].sort(([a], [b]) => imp.order.get(a) - imp.order.get(b));
  const groups = [...new Set(imp.months.flatMap(m => m.lines).filter(l => l.type === 'depense' && l.group).map(l => l.group))];

  const texts = chosen.flatMap(m => m.textAmounts.map(l => `${B.monthName(m.month)}, cellule ${l.cell} : ${l.label}, ${B.euro(l.amount)}`));
  const doubts = imp.months.filter(m => m.selected).flatMap(m => m.doubts.map(d => [m, d]));
  const unread = chosen.flatMap(m => m.unread.map(u => `${B.monthName(m.month)}, cellule ${u.cell} : ${u.label || 'sans nom'}, « ${u.value} »`));
  const count = chosen.reduce((t, m) => t + importLines(m).length, 0);
  const mode = (value, text) => { const i = h('input', { type: 'radio', name: 'mode', onchange: () => { imp.mode = value; imp.targets.clear(); imp.order = null; render(); } }); i.checked = imp.mode === value; return h('label', { class: 'pick' }, i, text); };
  const actions = () => h('div', { class: 'bar' }, cancelButton(),
    h('button', { class: 'primary', disabled: !count, onclick: confirmImport }, count ? `Importer ${count} opération${count > 1 ? 's' : ''}` : 'Aucun mois choisi'));

  return [h('div', { class: 'import', style: { display: 'grid', gap: '24px' } },
    problems,
    h('section', {},
      h('div', { class: 'head' }, h('h2', {}, 'Mois à importer'), actions()),
      h('p', { class: 'hint' }, 'Vérifiez avant de valider : rien n’est encore enregistré. Le fichier ne donne pas le jour, les opérations sont donc datées du 1er du mois.'),
      h('div', { class: 'scroll' }, h('table', { class: 'fold months3' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Mois'), h('th', {}, ''), ['Entrées', 'Dépenses', 'Épargne', 'Livrets', 'Non compté'].map(t => h('th', { class: 'num' }, t)))),
        h('tbody', {}, imp.months.map(m => h('tr', {},
          h('td', {}, check(m.selected, e => { m.selected = e.target.checked; render(); }, `Importer ${B.monthName(m.month)}`, B.monthName(m.month))),
          h('td', { class: 'sub wide' }, note(m)),
          (p => [p.income, p.expense, p.saved, p.livrets || 0, p.excluded].map((v, i) => h('td', { class: 'num', 'data-l': ['Entrées', 'Dépenses', 'Épargne', 'Livrets', 'Non compté'][i] }, B.euro(v))))(preview(m)))))))),
    (texts.length || doubts.length || unread.length) > 0 && h('section', {}, h('h2', {}, 'À vérifier dans votre fichier'),
      texts.length > 0 && [h('p', { class: 'hint' }, 'Saisis comme du texte : importés ici, mais Excel ne les compte pas dans ses totaux.'), h('ul', {}, texts.map(t => h('li', {}, t)))],
      doubts.length > 0 && [h('p', { class: 'hint', style: { marginTop: '14px' } }, 'Montants sans nom, peut-être des sous-totaux : ignorés, sauf si vous les cochez.'),
        doubts.map(([m, d]) => h('div', {}, check(!!d.keep, e => { d.keep = e.target.checked; render(); }, `Importer ${d.label}`, `${B.monthName(m.month)}, cellule ${d.cell} (${d.group}) : ${B.euro(d.amount)}`)))],
      unread.length > 0 && [h('p', { class: 'hint', style: { marginTop: '14px' } }, 'Montants négatifs ou illisibles : non importés.'), h('ul', {}, unread.map(t => h('li', {}, t)))]),
    lines.size > 0 && h('section', {},
      h('h2', {}, 'Classement'),
      h('fieldset', { 'aria-label': 'Classer les dépenses' }, mode('app', 'Dans les catégories de l’application'), mode('groups', `Dans les groupes du fichier (${groups.slice(0, 2).join(', ')}…)`)),
      h('p', { class: 'hint' }, 'Les lignes non reconnues sont en premier. Vos choix seront retenus pour les prochains imports.'),
      h('table', { class: 'fold' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Ligne du fichier'), h('th', { class: 'num' }, 'Mois'), h('th', { class: 'num' }, 'Total'), h('th', {}, 'Catégorie'))),
        h('tbody', {}, sorted.map(([k, e]) => {
          const s = h('select', { 'aria-label': `Catégorie de ${e.line.label}`, onchange: ev => { imp.targets.set(k, ev.target.value); render(); } },
            catsOf(e.line.type).map(c => h('option', { value: c.id }, c.name)),
            e.line.type === 'depense' && groups.filter(g => !nameTaken(g, 'depense')).map(g => h('option', { value: 'new:' + g }, `${g} (nouvelle)`)));
          const t = importTarget(e.line);
          s.value = t.startsWith('new:') ? catsOf(e.line.type).find(c => c.name.toLowerCase() === t.slice(4).toLowerCase())?.id || t : t;
          return h('tr', {}, h('td', { class: 'label' }, e.line.label, h('div', { class: 'sub' }, e.line.group)), h('td', { class: 'num sub', 'data-l': 'Mois :' }, e.count), h('td', { class: 'num end' }, B.euro(e.total)), h('td', { class: 'full' }, s));
        })))),
    actions())];
}
function confirmImport() {
  const chosen = state.import.months.filter(m => m.selected).map(m => ({ month: m.month, lines: importLines(m) }));
  const targets = new Map();
  for (const m of chosen) for (const l of m.lines) targets.set(I.lineKey(l), importTarget(l));
  const count = chosen.reduce((t, m) => t + m.lines.length, 0);
  state.import = null; state.view = 'annee'; state.month = chosen.at(-1).month; state.draft = null; state.editing = null;
  scrollTo({ top: 0 });
  undoable(`${count} opérations importées sur ${chosen.length} mois.`, () => I.applyImport(data, chosen, l => targets.get(I.lineKey(l)), newId));
}
// Prévient l'app Mac du type de fichier attendu, puis ouvre le sélecteur.
function pick(input, kind) { native?.postMessage({ action: 'pick', kind }); $(input).click(); }
window.openImport = () => { if (data) pick('file', 'xlsx'); };   // menu Mac : Cmd+I
$('import').onclick = window.openImport;
$('file').onchange = async e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) await importFiles(files); };

/* ---------- Sauvegarde JSON ---------- */
function backupView() {
  const r = state.restore;
  const cell = (d, f) => h('td', { class: 'num' }, d ? f(B.describe(d)) : '–');
  const row = (label, f) => h('tr', {}, h('td', {}, label), cell(data, f), cell(r.data, f));
  const period = d => d.first ? (d.first === d.last ? B.monthName(d.first) : `${B.monthName(d.first)} à ${B.monthName(d.last)}`) : '–';
  if (r) return [h('div', { class: 'import' }, h('section', {},
    h('h2', {}, 'Restaurer cette sauvegarde ?'),
    h('p', { class: 'hint' }, `« ${r.name} » va remplacer toutes vos données actuelles. Rien n’est fusionné : ce que vous avez saisi depuis cette sauvegarde disparaîtra. ${native ? 'Une copie de vos données actuelles est gardée dans le dossier des données (donnees.avant-restauration.json).' : 'Si vous voulez garder vos données actuelles, annulez et exportez-les d’abord.'}`),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'Actuellement'), h('th', { class: 'num' }, 'Sauvegarde'))),
      h('tbody', {}, row('Opérations', d => String(d.operations)), row('Période', period), row('Catégories', d => String(d.categories)), row('Catégories avec budget', d => String(d.budgets)), row('Projets', d => String(d.projects)))),
    h('div', { class: 'bar', style: { marginTop: '16px' } },
      h('button', { onclick: () => setView('sauvegarde') }, 'Annuler'),
      h('button', { class: 'primary', onclick: confirmRestore }, 'Remplacer mes données'))))];
  return [h('div', { class: 'import', style: { display: 'grid', gap: '24px' } },
    state.backupError && h('section', {}, h('h2', {}, 'Fichier non restauré'), h('p', { class: 'hint', role: 'alert', style: { margin: 0 } }, state.backupError)),
    data && h('section', {}, h('h2', {}, 'Exporter mes données'),
      h('p', { class: 'hint' }, (data.lastExport ? `Dernière sauvegarde le ${shortDate(data.lastExport)}. ` : '') + 'Enregistre tout dans un fichier JSON : opérations, catégories, budgets et projets. Gardez-le comme sauvegarde ou copiez-le sur un autre ordinateur. Il contient vos revenus et vos dépenses, sans mot de passe.'),
      h('div', { class: 'bar start' }, h('button', { class: 'primary', onclick: exportBackup }, 'Exporter en JSON'))),
    h('section', {}, h('h2', {}, 'Restaurer une sauvegarde'),
      h('p', { class: 'hint' }, 'Reprend un fichier JSON exporté par Mon Budget. Vous verrez son contenu avant de confirmer.'),
      h('div', { class: 'bar start' }, h('button', { class: 'primary', onclick: window.openRestore }, 'Choisir un fichier JSON'))),
    data && h('section', {}, h('h2', {}, 'Importer un planificateur Excel'),
      h('p', { class: 'hint' }, 'Ajoute à vos données les mois d’un planificateur de budget (.xlsx), sans toucher à vos saisies.'),
      h('div', { class: 'bar start' }, h('button', { class: 'primary', onclick: window.openImport }, 'Choisir un fichier Excel'))),
    !native && h('p', { class: 'hint', style: { margin: 0 } }, 'Vos données sont enregistrées uniquement dans cette application, sur cet appareil. Si vous la supprimez, elles sont effacées : exportez-les régulièrement.'))];
}
async function exportBackup() {
  try { if (await store.exportFile(`mon-budget-${today()}.json`, JSON.stringify({ ...data, lastExport: today(), exportSnooze: undefined }, null, 1))) { data.lastExport = today(); delete data.exportSnooze; commit(); toast('Sauvegarde exportée.'); } }
  catch (e) { toast(`L’export a échoué : ${e.message || e}`); }
}
async function readRestore(file) {
  setView('sauvegarde');
  try { state.restore = { name: file.name, data: B.readBackup(await file.text()) }; }
  catch (e) { state.backupError = `${file.name} : ${e.message || e}. Vos données n’ont pas changé.`; }
  render();
}
async function confirmRestore() {
  const restored = state.restore.data;
  try { await store.snapshot(); }
  catch (e) { return toast(`Restauration annulée, la copie de sécurité a échoué : ${e.message || e}`); }
  const { operations, last } = B.describe(restored);
  state.restore = null; state.draft = null; state.editing = null; state.search = '';
  state.view = operations ? 'annee' : 'mois'; state.month = last || B.monthOf(today());
  scrollTo({ top: 0 });
  const text = `${operations} opération${operations > 1 ? 's' : ''} restaurée${operations > 1 ? 's' : ''}.`;
  if (data) undoable(text, () => { data = restored; });
  else { data = restored; commit(); toast(text); }   // fichier de données illisible : rien à annuler
}
window.openRestore = () => pick('json', 'json');
window.openBackup = () => setView('sauvegarde');
$('json').onchange = async e => { const f = e.target.files[0]; if (f) await readRestore(f); e.target.value = ''; };

/* ---------- Navigation ---------- */
function changePeriod(month) {
  state.month = month; state.search = ''; state.suggest = null; state.formError = '';
  if (state.editing) { state.editing = null; state.draft = null; }
  else if (state.draft) state.draft.date = freshDraft().date;
}
function goTo(month) { changePeriod(month); setView('mois'); }
function setView(view) { if (view !== 'import') state.import = null; state.restore = null; state.backupError = ''; state.renaming = null; state.view = view; scrollTo({ top: 0 }); render(); }

function render() {
  hideTip();
  if (state.view === 'fiche' && ((state.fiche.kind === 'cat' && !data.categories.some(c => c.id === state.fiche.id)) || (['projet', 'tout'].includes(state.fiche.kind) && !projectName(state.fiche.id)))) state.view = state.fiche.from;
  if (state.view !== 'fiche' && state.view !== 'saisie') state.returnTo = null;
  const year = yearly();
  const tab = state.view === 'saisie' ? 'mois' : state.view === 'fiche' ? (state.fiche.from === 'saisie' ? 'mois' : state.fiche.from) : state.view;
  document.querySelectorAll('nav button').forEach(b => b.dataset.view === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('period').textContent = year ? state.month.slice(0, 4) : B.monthName(state.month);
  const now = B.monthOf(today());
  document.querySelector('.period').hidden = ['import', 'sauvegarde', 'saisie'].includes(state.view) || (state.view === 'fiche' && !year);
  $('import').hidden = state.view === 'import';
  $('today').style.visibility = (year ? state.month.slice(0, 4) === now.slice(0, 4) : state.month === now) ? 'hidden' : 'visible';
  if (!phone.matches && state.view === 'saisie') state.view = 'mois';
  const views = { mois: monthView, budgets: budgetsView, annee: yearView, import: importView, sauvegarde: backupView, fiche: ficheView };
  if (phone.matches) Object.assign(views, { mois: phoneMonth, budgets: phoneBudgets, annee: phoneYear, saisie: phoneEntry });
  $('main').replaceChildren(...views[state.view]().filter(Boolean));
}
const yearly = () => state.view === 'annee' || (state.view === 'fiche' && state.fiche.kind === 'cat');
const step = n => { if (!data) return; changePeriod(B.shiftMonth(state.month, yearly() ? 12 * n : n)); render(); };
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('today').onclick = () => { if (data) { changePeriod(B.monthOf(today())); render(); } };
document.querySelectorAll('nav button').forEach(b => { b.onclick = () => (data || b.dataset.view === 'sauvegarde') && setView(b.dataset.view); });
window.newOperation = () => { if (!data) return; if (state.editing) stopEditing(); setView('mois'); $('amount').focus(); };  // menu Mac : Cmd+N

(async () => {
  try {
    const text = await store.load();
    const loaded = text ? JSON.parse(text) : B.emptyData();
    if (!B.isValidData(loaded)) throw new Error('le contenu du fichier n’est pas reconnu');
    data = loaded;
    const old = B.migrate(data);
    B.complete(data);
    if (old) save();
    render();
    if (!phone.matches) $('amount').focus();
  } catch (e) {
    // On n'affiche rien de modifiable : un enregistrement écraserait le fichier existant.
    showError(`Impossible de lire vos données (${e.message || e}). ${native ? 'Le fichier n’a pas été modifié ; une copie de secours, donnees.precedent.json, se trouve dans le même dossier (menu Fichier). ' : ''}Vous pouvez aussi restaurer une sauvegarde JSON avec le bouton « Sauvegarde ».`);
  }
})();

// Version iPhone : fonctionne sans internet une fois ouverte, et demande au système de ne pas effacer les données.
if (!native && 'serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) toast('Nouvelle version disponible.', 'Actualiser', () => {
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      reg.waiting.postMessage('actualiser');
    }); };
    offer();
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
  }).catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
}
phone.addEventListener('change', () => { if (data) render(); });
