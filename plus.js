'use strict';
// Fiches (catégorie, projet, classement en lot), opérations fixes, budgets proposés et rappels.
// Communs au Mac et au téléphone ; chargé avant app.js, dont il réutilise les fonctions.
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
const shortDate = d => d.split('-').reverse().join('/');
const projectName = id => data.projects.find(p => p.id === id)?.name;

/* ---------- Texte et montant d'une opération ---------- */
function opNote(o) {
  if (o.refunds) return `déduit de « ${data.operations.find(x => x.id === o.refunds)?.label} »`;
  const back = o.type === 'depense' && B.refundMap(data).get(o.id);
  return [roleNote(o.category), o.project && projectName(o.project), back && `${B.euro(back, { auto: true })} remboursés sur ${B.euro(o.amount, { auto: true })}`].filter(Boolean).join(' · ');
}
const uncounted = o => !!(o.refunds || roleNote(o.category));
const opAmount = o => B.euro(o.type === 'entree' ? o.amount : -B.netAmount(o, B.refundMap(data)), { sign: !uncounted(o) });

/* ---------- Mois : un seul message à la fois, et le reste par jour ---------- */
function monthNotice() {
  const card = (text, no, onNo, yes, onYes) => h('div', { class: 'notice' }, h('p', {}, text), h('button', { onclick: onNo }, no), h('button', { class: 'primary', onclick: onYes }, yes));
  const missing = B.missingRecurring(data, state.month), n = missing.length;
  if (n) return card(`${plural(n, 'opération fixe', 'opérations fixes')} à ajouter ce mois-ci : ${missing.slice(0, 3).map(o => o.label).join(', ')}${n > 3 ? '…' : ''}`,
    'Ignorer', () => ignoreRecurring(missing), 'Ajouter', () => addRecurring(missing));
  if (state.month !== B.monthOf(today())) return null;   // pas de rappel en consultant un ancien mois
  const found = state.laterFixed ? [] : B.fixedCandidates(data);
  if (found.length) return card(`${plural(found.length, 'opération semble', 'opérations semblent')} revenir chaque mois : ${found.slice(0, 3).map(c => c.op.label).join(', ')}${found.length > 3 ? '…' : ''}`,
    'Plus tard', () => { state.laterFixed = true; render(); }, 'Vérifier', openFixed);
  if (B.backupDue(data, today())) return card(data.lastExport ? `Dernière sauvegarde le ${shortDate(data.lastExport)}. Pensez à en refaire une.` : 'Vos données ne sont que sur cet appareil. Pensez à les sauvegarder.',
    'Plus tard', () => { const d = new Date(); d.setDate(d.getDate() + 7); data.exportSnooze = B.isoDate(d); commit(); }, 'Sauvegarder', () => setView('sauvegarde'));
  return null;
}
function dailyLine() {
  if (state.month !== B.monthOf(today())) return null;
  const d = B.dailyLeft(data, today());
  if (!d) return null;
  const end = B.dateInMonth(state.month, 31).slice(8), later = [d.fixed && `${B.euro(d.fixed, { round: true })} de dépenses fixes`, d.saving && `${B.euro(d.saving, { round: true })} d’épargne`].filter(Boolean);
  const after = later.length ? `, une fois retirés ${later.join(' et ')} à venir` : '';
  return h('div', { class: 'daily' },
    h('strong', { class: d.left < 0 ? 'bad' : '' }, d.left < 0 ? `▲ Il manque ${B.euro(-d.left, { round: true })}` : `${B.euro(Math.floor(d.perDay / 100) * 100, { round: true })} par jour`),
    h('span', { class: 'sub' }, d.left < 0 ? `pour finir le mois${after}` : `jusqu’au ${end} : il reste ${B.euro(d.left, { round: true })}${after}`));
}

/* ---------- Opérations fixes ---------- */
function openFixed() { if (phone.matches) sub.budgets = 'fixes'; setView('budgets'); if (!phone.matches) $('fixes')?.scrollIntoView(); }
function markFixed(list) {
  undoable(`${plural(list.length, 'opération marquée fixe', 'opérations marquées fixes')}.`, () => list.forEach(({ op }) => {
    const o = data.operations.find(x => x.id === op.id); o.serie = newId(); o.day = Number(o.date.slice(8));
  }));
}
function fixedSection() {
  const found = B.fixedCandidates(data), series = B.seriesList(data);
  const line = (o, note, ...buttons) => state.renaming === o.id ? renameForm(o) : h('div', { class: 'oprow' }, h('span', { class: 'label' },
    h('button', { class: 'rename', 'aria-label': `Renommer ${o.label}`, title: 'Renommer', onclick: () => { state.renaming = o.id; render(); $('rename').select(); } }, o.label, h('span', { class: 'pen', 'aria-hidden': 'true' }, '✎')), h('span', { class: 'sub' }, `${catName(o.category)} · ${note}`)), h('strong', { class: 'num' }, B.euro(o.type === 'entree' ? o.amount : -o.amount, { sign: true })), h('span', { class: 'rowbtns' }, buttons));
  const total = series.filter(o => o.type === 'depense' && !B.roleOf(data, o.category)).reduce((t, o) => t + o.amount, 0);
  return h('section', { id: 'fixes' },
    h('h2', {}, 'Opérations fixes'),
    h('p', { class: 'hint' }, 'Loyer, abonnements, salaire… Chaque mois, l’application vous propose de les ajouter en une fois. Touchez un nom pour le modifier.'),
    found.length > 0 && h('div', { class: 'block' },
      h('div', { class: 'head' }, h('h3', {}, 'Repérées dans votre historique'), found.length > 1 && h('button', { class: 'primary', onclick: () => markFixed(found) }, `Tout marquer (${found.length})`)),
      found.map(c => line(c.op, `présent ${c.months} mois`,
        h('button', { 'aria-label': `${c.op.label} n’est pas fixe`, onclick: () => undoable('Ne sera plus proposé.', () => data.notFixed.push(c.key)) }, 'Non'),
        h('button', { class: 'accent', 'aria-label': `Marquer ${c.op.label} comme fixe`, onclick: () => markFixed([c]) }, 'Marquer')))),
    series.length > 0 && h('div', { class: 'block' },
      h('div', { class: 'head' }, h('h3', {}, 'Actives'), h('span', { class: 'sub' }, `${B.euro(total, { round: true })} de dépenses par mois`)),
      series.map(o => line(o, `le ${o.day || Number(o.date.slice(8))} du mois`,
        h('button', { 'aria-label': `Arrêter ${o.label}`, onclick: () => undoable(`« ${o.label} » n’est plus fixe.`, () => { B.stopSerie(data, o.serie); data.notFixed.push(B.fixedKey(o)); }) }, 'Arrêter')))),
    !found.length && !series.length && h('p', { class: 'empty' }, 'Rien pour l’instant. Cochez « Revient chaque mois » en ajoutant une opération.'));
}

function renameForm(o) {
  const close = () => { state.renaming = null; render(); };
  const input = h('input', { id: 'rename', value: o.label, maxlength: 120, autocomplete: 'off', 'aria-label': `Nouveau nom de ${o.label}`, onkeydown: e => { if (e.key === 'Escape') close(); } });
  return h('form', { class: 'oprow', onsubmit: e => {
    e.preventDefault();
    const name = input.value.trim(), same = x => x.type === o.type && B.norm(x.label) === B.norm(name) && B.fixedKey(x) !== B.fixedKey(o) && x.serie !== (o.serie || null);
    if (!name) { toast('Le nom ne peut pas être vide.'); return input.focus(); }
    if (name === o.label) return close();
    // Deux fixes du même nom seraient confondues au moment de les ajouter.
    if ([...B.seriesList(data), ...B.fixedCandidates(data).map(c => c.op)].some(same)) { toast('Une autre opération fixe porte déjà ce nom.'); return input.focus(); }
    state.renaming = null;
    undoable(`Renommée « ${name} », dans tous les mois.`, () => B.renameFixed(data, o, name));
  } }, input, h('button', { type: 'button', onclick: close }, 'Annuler'), h('button', { class: 'primary' }, 'OK'));
}

/* ---------- Budgets proposés ---------- */
function suggestSection() {
  const list = B.suggestBudgets(data, state.month);
  if (!list.length) return null;
  if (!state.suggest) return h('div', { class: 'notice' }, h('p', {}, `${plural(list.length, 'budget')} à proposer d’après vos derniers mois.`), h('button', { class: 'primary', onclick: () => { state.suggest = new Map(); render(); } }, 'Voir'));
  const count = () => list.filter(x => pickOf(x).on).length;
  const pickOf = x => { if (!state.suggest.has(x.id)) state.suggest.set(x.id, { on: true, text: B.amountInput(x.amount) }); return state.suggest.get(x.id); };
  const go = h('button', { class: 'primary', onclick: () => {
    const chosen = list.filter(x => pickOf(x).on).map(x => [x.id, B.parseAmount(pickOf(x).text), x.name]);
    const wrong = chosen.find(([, v]) => v === null);
    if (wrong) return toast(`Montant non reconnu pour « ${wrong[2]} ».`);
    state.suggest = null;
    undoable(`${plural(chosen.length, 'budget défini', 'budgets définis')}.`, () => chosen.forEach(([id, v]) => B.setBudget(data, id, state.month, v)));
  } });
  const label = () => { go.textContent = `Appliquer (${count()})`; go.disabled = !count(); };
  label();
  return h('section', {}, h('h2', {}, 'Budgets proposés'),
    h('p', { class: 'hint' }, `Calculés sur un mois habituel : les mois exceptionnels et les projets ne comptent pas. Corrigez si besoin ; ils vaudront à partir de ${B.monthName(state.month)}.`),
    list.map(x => {
      const p = pickOf(x), box = h('input', { type: 'checkbox', 'aria-label': `Budget ${x.name}`, onchange: e => { p.on = e.target.checked; label(); } });
      box.checked = p.on;
      return h('div', { class: 'oprow' }, h('label', { class: 'pickrow' }, box, h('span', { class: 'label' }, x.name, h('span', { class: 'sub' }, `mois habituel : ${B.euro(x.usual, { round: true })}`))),
        h('input', { class: 'boxed short', inputmode: 'decimal', 'aria-label': `Montant pour ${x.name}`, value: p.text, oninput: e => { p.text = e.target.value; } }));
    }),
    h('div', { class: 'bar2' }, h('button', { onclick: () => { state.suggest = null; render(); } }, 'Fermer'), go));
}

/* ---------- Projets ---------- */
function projectForm(done) {
  const input = h('input', { placeholder: 'Nouveau projet, ex. : vacances', 'aria-label': 'Nom du nouveau projet', maxlength: 40 });
  return h('form', { class: 'add', onsubmit: e => {
    e.preventDefault();
    const id = createProject(input.value);
    if (id) { commit(); done(id); } else input.focus();
  } }, input, h('button', { class: 'primary' }, 'Créer'));
}
function createProject(text) {
  const name = text.trim();
  if (!name) { toast('Donnez un nom au projet.'); return null; }
  if (data.projects.some(p => B.norm(p.name) === B.norm(name))) { toast('Ce projet existe déjà.'); return null; }
  const id = newId(); data.projects.push({ id, name }); return id;
}
function projectsSection() {
  const refunds = B.refundMap(data);
  return h('section', {}, h('h2', {}, 'Projets'),
    h('p', { class: 'hint' }, 'Un voyage, des travaux… Leurs dépenses restent dans vos totaux, mais ne consomment pas vos budgets habituels.'),
    data.projects.map(p => {
      const ops = data.operations.filter(o => o.project === p.id), months = ops.map(o => B.monthOf(o.date)).sort();
      return h('button', { class: 'oprow', onclick: () => openFiche('projet', p.id) }, h('span', { class: 'label' }, p.name,
        h('span', { class: 'sub' }, ops.length ? `${plural(ops.length, 'dépense')} · ${B.monthName(months[0])}${months[0] === months.at(-1) ? '' : ` à ${B.monthName(months.at(-1))}`}` : 'Aucune dépense')),
        h('strong', { class: 'num' }, B.euro(ops.reduce((t, o) => t + B.netAmount(o, refunds), 0))), h('span', { class: 'sub', 'aria-hidden': 'true' }, '›'));
    }),
    projectForm(id => openFiche('projet', id)));
}

/* ---------- Fiches ---------- */
// kind : cat (une catégorie sur l'année), projet, mois (classer en lot), tout (remplir un projet), lien (choisir la dépense remboursée)
function openFiche(kind, id) {
  const back = state.view === 'fiche' ? state.fiche : null;
  state.fiche = { kind, id, from: back ? back.from : state.view, parent: back, selecting: kind === 'mois' || kind === 'tout', picked: new Set(), search: '', target: '' };
  setView('fiche');
}
function closeFiche() {
  const f = state.fiche;
  if (f.parent) { state.fiche = f.parent; state.fiche.picked.clear(); setView('fiche'); }
  else { state.fiche = null; setView(f.from); }
}
const openRow = c => openFiche(c.project ? 'projet' : 'cat', c.id);
function ficheOps(f) {
  const plain = o => o.type === 'depense' && B.roleOf(data, o.category) !== 'epargne';
  const test = { cat: o => o.type === 'depense' && o.category === f.id && !o.project && o.date.startsWith(state.month.slice(0, 4)), projet: o => o.project === f.id,
    mois: o => B.monthOf(o.date) === state.month, tout: o => plain(o) && !o.project, lien: o => plain(o) && o.id !== state.editing }[f.kind];
  return data.operations.filter(test).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function ficheView() {
  const f = state.fiche, all = ficheOps(f), refunds = B.refundMap(data);
  const year = state.month.slice(0, 4), total = all.reduce((t, o) => t + B.netAmount(o, refunds), 0);
  const cat = f.kind === 'cat', project = f.kind === 'projet' && data.projects.find(p => p.id === f.id);
  const title = { cat: () => catName(f.id), projet: () => project.name, mois: () => `Classer les opérations de ${B.monthName(state.month)}`, tout: () => `Ajouter à « ${projectName(f.id)} »`, lien: () => 'Quelle dépense est remboursée ?' }[f.kind]();
  return [h('div', { class: 'fiche' },
    h('button', { class: 'accent backbtn', onclick: closeFiche }, '‹ Retour'),
    h('section', {}, h('h2', {}, title),
      (cat || project) && h('div', { class: 'total' }, B.euro(total)),
      cat && all.length > 0 && ficheChart(all, refunds, total, year),
      project && [h('p', { class: 'hint' }, all.length ? `${plural(all.length, 'dépense')}, tous mois confondus, remboursements déduits.` : 'Ajoutez-y les dépenses déjà saisies, même sur plusieurs mois.'),
        h('div', { class: 'bar2 start' }, h('button', { class: 'primary', onclick: () => openFiche('tout', f.id) }, 'Ajouter des dépenses'),
          h('button', { onclick: () => { state.fiche = null; state.view = f.from; undoable(`Projet « ${project.name} » supprimé. Ses dépenses sont conservées.`, () => B.removeProject(data, f.id)); } }, 'Supprimer le projet'))]),
    ficheList(f, all))];
}
function ficheChart(ops, refunds, total, year) {
  const sums = Array(12).fill(0);
  for (const o of ops) sums[Number(o.date.slice(5, 7)) - 1] += B.netAmount(o, refunds);
  const active = B.yearSummary(data, year).active, ticks = B.niceScale(Math.max(...sums) / 100, 3), top = ticks.at(-1) || 1;
  const months = sums.map((v, i) => ({ v, month: `${year}-${String(i + 1).padStart(2, '0')}` }));
  return [h('p', { class: 'hint' }, `en ${year}, soit ${B.euro(Math.round(total / active), { round: true })} par mois. Projets non compris.`),
    h('div', { class: 'fbars' },
      ticks.map(t => h('div', { class: 'grid' + (t ? '' : ' base'), style: { bottom: t / top * 100 + '%' } }, t ? h('span', {}, t.toLocaleString('fr-FR') + ' €') : '')),
      months.map(m => { const show = e => tip(e, B.monthName(m.month), [['var(--blue)', B.euro(m.v), 'dépensés']]);
        return h('button', { 'aria-label': `${B.monthName(m.month)} : ${B.euro(m.v)}`, onpointermove: show, onfocus: show, onclick: show, onpointerleave: hideTip, onblur: hideTip }, h('i', { style: { height: m.v / 100 / top * 100 + '%' } })); })),
    h('div', { class: 'finit', 'aria-hidden': 'true' }, months.map(m => h('span', {}, B.monthName(m.month, { month: 'narrow' }))))];
}

function ficheList(f, all) {
  const body = h('div', {}), bar = h('div', {});
  const shown = () => { const q = B.norm(f.search); return all.filter(o => B.norm(`${o.label} ${catName(o.category)} ${o.project ? projectName(o.project) : ''}`).includes(q)); };
  const fill = () => {
    const ops = shown();
    body.replaceChildren(...(ops.length ? ops.map(o => {
      const text = h('span', { class: 'label' }, o.label, h('span', { class: 'sub' }, [shortDate(o.date), f.kind !== 'cat' && catName(o.category), opNote(o)].filter(Boolean).join(' · ')));
      const amount = h('span', { class: 'num' + (uncounted(o) ? ' sub' : '') }, opAmount(o));
      if (f.selecting) {
        const box = h('input', { type: 'checkbox', onchange: e => { e.target.checked ? f.picked.add(o.id) : f.picked.delete(o.id); fillBar(); } });
        box.checked = f.picked.has(o.id);
        return h('label', { class: 'oprow' }, box, text, amount);
      }
      return h('button', { class: 'oprow', 'aria-label': f.kind === 'lien' ? `Choisir ${o.label}` : `Modifier ${o.label}`, onclick: () => (f.kind === 'lien' ? pickRefund(o) : editFromFiche(o)) }, text, amount);
    }) : [h('p', { class: 'empty' }, all.length ? 'Aucune opération ne correspond.' : 'Aucune opération.')]));
  };
  const fillBar = () => bar.replaceChildren(...(f.selecting ? [selectionBar(f, shown, () => { fill(); fillBar(); })] : []));
  fill(); fillBar();
  return h('section', {},
    h('div', { class: 'head' }, h('input', { type: 'search', placeholder: 'Rechercher', 'aria-label': 'Rechercher', value: f.search, oninput: e => { f.search = e.target.value; fill(); fillBar(); } }),
      ['cat', 'projet'].includes(f.kind) && all.length > 0 && h('button', { class: 'accent', onclick: () => { f.selecting = !f.selecting; f.picked.clear(); render(); } }, f.selecting ? 'Terminer' : 'Sélectionner')),
    bar, body);
}

function selectionBar(f, shown, refresh) {
  const ops = data.operations.filter(o => f.picked.has(o.id)), n = ops.length;
  const visible = shown(), allOn = visible.length > 0 && visible.every(o => f.picked.has(o.id));
  const everything = h('button', { class: 'accent', onclick: () => { visible.forEach(o => (allOn ? f.picked.delete(o.id) : f.picked.add(o.id))); refresh(); } }, allOn ? 'Tout décocher' : 'Tout cocher');
  const head = h('span', { class: 'count', role: 'status' }, n ? `${plural(n, 'sélectionnée')} · ${B.euro(ops.reduce((t, o) => t + o.amount, 0), { round: true })}` : 'Cochez des opérations');
  if (f.kind === 'tout') return h('div', { class: 'selbar' }, head, everything, h('button', { class: 'primary', disabled: !n, onclick: () => { state.fiche = f.parent; state.fiche.picked.clear(); moveTo(ops, 'p:' + f.id); } }, 'Ajouter au projet'));
  const types = new Set(ops.map(o => o.type)), type = types.size === 1 ? [...types][0] : null, expense = type === 'depense';
  const name = h('input', { placeholder: 'Nom du projet', 'aria-label': 'Nom du nouveau projet', maxlength: 40, hidden: f.target !== 'new' });
  const choices = [['', n && !type ? 'Dépenses et entrées mélangées' : 'Déplacer vers…'],
    ...(type ? catsOf(type).filter(c => !(f.kind === 'cat' && c.id === f.id)).map(c => ['c:' + c.id, c.name]) : [])];
  const projects = expense ? [...data.projects.filter(p => !(f.kind === 'projet' && p.id === f.id)).map(p => ['p:' + p.id, p.name]), ...(ops.some(o => o.project) ? [['none', 'Retirer du projet']] : []), ['new', 'Nouveau projet…']] : [];
  if (![...choices, ...projects].some(([v]) => v === f.target)) { f.target = ''; name.hidden = true; }
  const option = ([value, text]) => h('option', { value }, text);
  const go = h('button', { class: 'primary', disabled: !n || !f.target, onclick: () => {
    let target = f.target;
    if (target === 'new') { const before = JSON.stringify(data), id = createProject(name.value); if (!id) return name.focus(); target = 'p:' + id; moveTo(ops, target, before); }
    else moveTo(ops, target);
  } }, 'Appliquer');
  const select = h('select', { 'aria-label': 'Déplacer vers', disabled: !type, onchange: e => { f.target = e.target.value; name.hidden = f.target !== 'new'; go.disabled = !n || !f.target; if (!name.hidden) name.focus(); } },
    choices.map(option), projects.length > 0 && h('optgroup', { label: 'Projets' }, projects.map(option)));
  select.value = f.target;
  return h('div', { class: 'selbar' }, head, everything, select, name, go);
}
function moveTo(ops, target, before) {
  const ids = new Set(ops.map(o => o.id)), id = target.slice(2);
  const where = target === 'none' ? 'hors projet' : `dans « ${target[0] === 'p' ? projectName(id) : catName(id)} »`;
  state.fiche?.picked.clear();
  if (state.fiche) state.fiche.target = '';
  undoable(`${plural(ops.length, 'opération classée', 'opérations classées')} ${where}.`, () => {
    for (const o of data.operations) if (ids.has(o.id)) {
      if (target === 'none') delete o.project; else if (target[0] === 'p') o.project = id; else o.category = id;
    }
    B.cleanLinks(data);
  }, before);
}

/* ---------- Retour à la fiche après une modification, et lien d'un remboursement ---------- */
function editFromFiche(o) {
  const f = state.fiche;
  state.month = B.monthOf(o.date);
  if (!phone.matches) state.view = 'mois';
  startEdit(o);
  if (phone.matches) state.returnTo = f;
}
function chooseRefund() { const back = state.view; openFiche('lien'); state.fiche.from = back; }
function pickRefund(o) { state.draft.refunds = o.id; closeFiche(); }
function entryExtras(d) {
  const linked = d.refunds && data.operations.find(o => o.id === d.refunds);
  if (d.type === 'entree') {
    if (B.roleOf(data, d.category) === 'livret') return null;
    return h('div', { class: 'extra' }, linked
      ? [h('span', {}, `Rembourse « ${linked.label} » (${B.euro(linked.amount)}, ${shortDate(linked.date)})`), h('button', { type: 'button', onclick: () => { d.refunds = ''; render(); } }, 'Retirer')]
      : h('button', { type: 'button', class: 'accent', onclick: chooseRefund }, 'C’est un remboursement : choisir la dépense'));
  }
  if (!data.projects.length || B.roleOf(data, d.category) === 'epargne') return null;
  const s = h('select', { onchange: e => { d.project = e.target.value; } }, h('option', { value: '' }, 'Aucun'), data.projects.map(p => h('option', { value: p.id }, p.name)));
  s.value = projectName(d.project) ? d.project : '';
  return h('div', { class: 'extra' }, h('label', {}, 'Projet', s));
}
function guessCategory(d) {
  if (d.touched) return;
  const id = I.guessFromLabel(data, d.type, d.label);
  if (!id || id === d.category || !$('category')) return;
  d.category = id; $('category').value = id;
}
