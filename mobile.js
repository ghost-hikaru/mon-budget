'use strict';
// Écrans du téléphone : une idée par écran, le détail dans des sous-pages.
// Chargé avant app.js, dont il réutilise les fonctions (h, state, data, render…).
const phone = matchMedia('(max-width: 600px)');
const sub = { mois: 'depenses', annee: 'evolution', budgets: 'montants' };
const chart = { metric: 'expense', month: null };
const METRICS = { expense: ['Dépenses', '--orange'], income: ['Entrées', '--blue'], saved: ['Épargne', '--aqua'] };
const round = c => window.Budget.euro(c, { round: true });

function subTabs(view, tabs) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Sous-pages' }, tabs.map(([id, text]) =>
    h('button', { 'aria-pressed': String(sub[view] === id), onclick: () => { sub[view] = id; render(); } }, text)));
}
const mini = (label, value, color) => h('div', {}, h('dt', {}, h('i', { style: { background: `var(${color})` } }), label), h('dd', {}, value));

function phoneMonth() {
  const s = B.monthSummary(data, state.month);
  return [h('div', { class: 'phone' },
    h('div', { class: 'top' },
      h('div', { class: 'sub' }, 'Solde du mois'), h('div', { class: 'big' + (s.balance < 0 ? ' bad' : '') }, B.euro(s.balance)),
      h('dl', { class: 'minis' }, mini('Entrées', round(s.income), '--blue'), mini('Dépenses', round(s.expense), '--orange'), mini('Épargne', round(s.saved), '--aqua'))),
    dailyLine(),
    s.hasBudget && h('div', { class: 'budgetline' },
      h('div', { class: 'row' }, h('span', { class: s.budgetLeft < 0 ? 'bad' : '' }, s.budgetLeft < 0 ? `▲ Budget dépassé de ${round(-s.budgetLeft)}` : `Reste ${round(s.budgetLeft)} à dépenser`), h('span', { class: 'sub' }, `sur ${round(s.budgetTotal)}`)),
      h('div', { class: 'meter' }, h('div', { class: 'fill' + (s.budgetLeft < 0 ? ' over' : ''), style: { width: Math.min(100, (s.budgetTotal - s.budgetLeft) / s.budgetTotal * 100) + '%' } }))),
    monthNotice(),
    subTabs('mois', [['depenses', 'Dépenses'], ['operations', 'Opérations']]),
    sub.mois === 'depenses' ? phoneCategories(s) : phoneOperations()),
  h('button', { class: 'fab primary', 'aria-label': 'Ajouter une opération', onclick: () => { state.editing = null; state.draft = null; state.formError = ''; setView('saisie'); } }, '+')];
}

function phoneCategories(s) {
  const list = [...s.categories].filter(c => c.spent || c.budget !== null);
  if (!list.length) return h('p', { class: 'empty' }, 'Aucune dépense ce mois-ci. Touchez + pour ajouter la première.');
  const max = Math.max(...list.map(c => Math.max(c.spent, c.budget || 0))), shown = state.allCats ? list : list.slice(0, 5);
  return h('section', {}, shown.map(c => {
    const over = c.budget !== null && c.spent > c.budget;
    return h('button', { class: 'cat', 'aria-label': `Détail de ${c.name}`, onclick: () => openRow(c) },
      h('div', { class: 'row' }, h('span', {}, c.name, c.project && h('span', { class: 'sub' }, ' · projet')), h('strong', { class: 'amount' }, round(c.spent))),
      h('div', { class: 'track' }, h('div', { class: 'fill' + (over ? ' over' : '') + (c.spent ? '' : ' none'), style: { width: c.spent / max * 100 + '%' } }),
        c.budget !== null && h('div', { class: 'mark', style: { left: c.budget / max * 100 + '%' } })),
      c.budget !== null && h('div', { class: 'sub' + (over ? ' bad' : '') }, over ? `▲ Dépassé de ${round(c.spent - c.budget)}` : `Reste ${round(c.budget - c.spent)} sur ${round(c.budget)}`));
  }), list.length > 5 && h('button', { class: 'more', onclick: () => { state.allCats = !state.allCats; render(); } }, state.allCats ? 'Réduire' : `Voir les ${list.length - 5} autres`));
}

function phoneOperations() {
  const body = h('div', {});
  const fill = () => {
    const { all, ops } = findOperations();
    body.replaceChildren(!ops.length ? h('p', { class: 'empty' }, all.length ? 'Aucune opération ne correspond.' : 'Aucune opération ce mois-ci. Touchez + pour commencer.')
      : h('div', { class: 'list' }, ops.map(o => h('button', { class: 'item', 'aria-label': `Modifier ${o.label}`, onclick: () => startEdit(o) },
        h('span', { class: 'label' }, o.label, h('span', { class: 'sub' }, [`${o.date.slice(8)}/${o.date.slice(5, 7)}`, catName(o.category), opNote(o)].filter(Boolean).join(' · '))),
        h('span', { class: 'amount' + (uncounted(o) ? ' sub' : '') }, opAmount(o))))));
  };
  fill();
  return h('section', {}, h('input', { type: 'search', placeholder: 'Rechercher', 'aria-label': 'Rechercher une opération', value: state.search, oninput: e => { state.search = e.target.value; fill(); } }), body, findOperations().all.length > 1 && h('button', { class: 'more', onclick: () => openFiche('mois') }, 'Classer en lot'));
}

function phoneEntry() {
  const o = state.editing && data.operations.find(x => x.id === state.editing);
  return [h('div', { class: 'phone' }, h('button', { class: 'back', onclick: stopEditing }, '‹ Retour'), entryForm(),
    o && h('button', { class: 'danger', onclick: () => { leaveEntry(); removeOperation(o); } }, 'Supprimer cette opération'))];
}

function phoneYear() {
  const y = B.yearSummary(data, state.month.slice(0, 4));
  if (!y.active) return [h('p', { class: 'empty' }, `Aucune opération en ${y.year}.`)];
  return [h('div', { class: 'phone' },
    h('div', { class: 'top' }, h('div', { class: 'sub' }, `Solde de l’année, sur ${y.active} mois`), h('div', { class: 'big' + (y.balance < 0 ? ' bad' : '') }, B.euro(y.balance))),
    subTabs('annee', [['evolution', 'Évolution'], ['mois', 'Par mois'], ['categories', 'Catégories'], ['projets', 'Projets']]),
    { evolution: phoneChart, mois: phoneMonths, categories: phoneYearCategories, projets: projectsSection }[sub.annee](y))];
}

function phoneChart(y) {
  const [name, color] = METRICS[chart.metric];
  const active = y.months.filter(m => m.count);
  const picked = active.find(m => m.month === chart.month) || active.at(-1);
  const ticks = B.niceScale(Math.max(1, ...y.months.map(m => m[chart.metric])) / 100, 3), top = ticks.at(-1);
  const total = y[chart.metric];
  return h('section', {},
    h('div', { class: 'seg small', role: 'group', 'aria-label': 'Donnée affichée' }, Object.entries(METRICS).map(([id, [text]]) =>
      h('button', { 'aria-pressed': String(id === chart.metric), onclick: () => { chart.metric = id; render(); } }, text))),
    h('div', { class: 'read' }, h('strong', {}, round(Math.round((total - (chart.metric === 'expense' ? y.projects : 0)) / y.active))), h('span', { class: 'sub' }, `par mois ${chart.metric === 'expense' && y.projects ? 'hors projets' : 'en moyenne'} · ${round(total)} au total`)),
    h('div', { class: 'bars' },
      ticks.map(t => h('div', { class: 'grid' + (t ? '' : ' base'), style: { bottom: t / top * 100 + '%' } }, t ? h('span', {}, t.toLocaleString('fr-FR') + ' €') : '')),
      y.months.map(m => h('button', { class: 'bar1', disabled: !m.count, 'aria-pressed': String(m === picked), 'aria-label': `${B.monthName(m.month)} : ${name} ${B.euro(m[chart.metric])}`, onclick: () => { chart.month = m.month; render(); } },
        h('i', { style: { background: `var(${color})`, height: m[chart.metric] / 100 / top * 100 + '%' } })))),
    h('div', { class: 'initials', 'aria-hidden': 'true' }, y.months.map(m => h('span', { class: m === picked ? 'on' : '' }, B.monthName(m.month, { month: 'narrow' })))),
    h('div', { class: 'picked' }, h('div', { class: 'row' }, h('strong', { class: 'cap' }, B.monthName(picked.month, { month: 'long' })), h('strong', {}, B.euro(picked[chart.metric]))),
      h('button', { class: 'more', onclick: () => goTo(picked.month) }, 'Ouvrir ce mois ›')));
}

function phoneMonths(y) {
  return h('section', {}, h('div', { class: 'list' }, y.months.filter(m => m.count).reverse().map(m => h('button', { class: 'item', onclick: () => goTo(m.month) },
    h('span', { class: 'label' }, h('span', { class: 'cap' }, B.monthName(m.month, { month: 'long' })), h('span', { class: 'sub' }, `${round(m.expense)} dépensés`)),
    h('span', { class: 'amount' + (m.balance < 0 ? ' bad' : '') }, B.euro(m.balance, { round: true, sign: true }), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'))))),
    h('button', { class: 'more', onclick: exportYear }, 'Exporter pour Excel'));
}

function phoneYearCategories(y) {
  if (!y.categories.length) return h('p', { class: 'empty' }, 'Aucune dépense cette année.');
  const max = y.categories[0].total;
  return h('section', {}, y.categories.map(c => h('button', { class: 'cat', 'aria-label': `Détail de ${c.name}`, onclick: () => openRow(c) },
    h('div', { class: 'row' }, h('span', {}, c.name), h('strong', { class: 'amount' }, round(c.total))),
    h('div', { class: 'track' }, h('div', { class: 'fill', style: { width: c.total / max * 100 + '%' } })),
    h('div', { class: 'sub' }, `${c.project ? 'Projet' : `${round(c.average)} par mois`} · ${Math.round(c.share * 100)} %`))));
}

function phoneBudgets() {
  const s = B.monthSummary(data, state.month);
  return [h('div', { class: 'phone' }, subTabs('budgets', [['montants', 'Montants'], ['fixes', 'Fixes'], ['categories', 'Catégories']]),
    sub.budgets === 'fixes' ? fixedSection() : sub.budgets === 'montants'
      ? [suggestSection(), h('section', {}, h('p', { class: 'hint' }, `Valables à partir de ${B.monthName(state.month)}.`),
        catsOf('depense').map(c => h('label', { class: 'line' },
          h('span', { class: 'label' }, c.name, h('span', { class: 'sub' }, c.role === 'epargne' ? `${round(s.spent[c.id] || 0)} versés · objectif` : `${round(s.spent[c.id] || 0)} dépensés`)), budgetInput(c))),
        h('div', { class: 'line' }, h('strong', {}, 'Total hors épargne'), h('strong', { id: 'budget-total' }, B.euro(s.budgetTotal))))]
      : [['depense', 'Dépenses', 'Nouvelle catégorie'], ['entree', 'Entrées', 'Nouvelle catégorie']].map(([type, title, add]) => h('section', { class: 'manage' }, h('h2', {}, title),
        catsOf(type).map(c => h('div', { class: 'line' }, h('div', { class: 'label' }, nameInput(c), type === 'entree' && roleSelect(c)), deleteButton(c))), addForm(type, add))))];
}
