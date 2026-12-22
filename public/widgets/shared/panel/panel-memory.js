/**
 * OrgX panel · where you were.
 *
 * Hosts re-create the panel's frame whenever they like: ChatGPT does it after
 * a message is sent, a phone does it when the app comes back. Everything the
 * person had open or half written used to go with it. This keeps the place
 * (tab, selected rows, filters, scroll) and unsent words for this browser tab
 * only (sessionStorage), and gives them back to the same workspace.
 *
 * What it never keeps: approval tokens, rulings, a pending batch, or anything
 * OrgX sent. A decision's words come back only while it is the same version.
 */
(function (global) {
  'use strict';

  var KEY = 'orgx.panel.place.v1';
  /** Unsent words are worth a working day; a view is only "where you were" for a short while. */
  var WORDS_MS = 12 * 60 * 60 * 1000;
  var PLACE_MS = 30 * 60 * 1000;
  var MAX_CHARS = 200000;
  /** The view: safe to restore whatever has changed in OrgX since. */
  var PLACE = ['tab', 'workSel', 'workFilter', 'workQuery', 'workGroup', 'workExpanded', 'doneRange', 'doneLens', 'receiptSel',
    'outSel', 'outRange', 'outFamily', 'outGoal', 'goalSel', 'queueAll'];
  /** Words and picks, keyed by decision id. */
  var BY_DECISION = ['selections', 'rejectPicks', 'answers', 'notes', 'forms', 'reviews', 'remember', 'barCriteria', 'backDrafts'];

  function store() { try { return global.sessionStorage || null; } catch (_) { return null; } }
  function plain(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function versions(snapshot) {
    var out = {};
    (snapshot.queue || []).concat(snapshot.focus ? [snapshot.focus] : []).forEach(function each(d) { if (d && d.id) out[d.id] = d.version || ''; });
    return out;
  }

  function save(ui, scroll, now) {
    var s = ui.snapshot;
    var box = store();
    if (!box || !s || s.state !== 'ok' || !s.workspace) return false;
    var seen = versions(s);
    var kept = { at: now || Date.now(), workspace: s.workspace.id, focus: s.focus ? s.focus.id : null, asked: ui.askedFor || null, place: {}, words: {}, versions: {}, scroll: scroll || {},
      composer: ui.composer ? { id: ui.composer.id, own: Boolean(ui.composer.own) } : null,
      start: ui.startText || '', goal: ui.goalForm && ui.goalForm.open ? ui.goalForm.text || '' : null };
    PLACE.forEach(function each(k) { kept.place[k] = ui[k]; });
    BY_DECISION.forEach(function each(k) {
      Object.keys(ui[k] || {}).forEach(function one(id) {
        if (!(id in seen) || ui.rulings[id]) return;
        (kept.words[k] = kept.words[k] || {})[id] = ui[k][id];
        kept.versions[id] = seen[id];
      });
    });
    try {
      var text = JSON.stringify(kept);
      if (text.length > MAX_CHARS) return false;
      box.setItem(KEY, text);
      return true;
    } catch (_) { return false; }
  }

  /**
   * Put the place back into `ui` for this snapshot. Returns null when there is
   * nothing to restore, else { focus, scroll } for the caller to act on.
   */
  function restore(ui, snapshot, tabs, opts) {
    var box = store();
    var now = opts && opts.now || Date.now();
    var kept = null;
    try { kept = box ? JSON.parse(box.getItem(KEY) || 'null') : null; } catch (_) { return null; }
    if (!plain(kept) || !snapshot || !snapshot.workspace || kept.workspace !== snapshot.workspace.id) return null;
    if (!(kept.at > now - WORDS_MS)) return null;
    // The chat opening a decision wins over the one left open, once: the same frame made again is not a new ask.
    var asked = opts && opts.askedFor || null;
    var here = kept.at > now - PLACE_MS && (!asked || asked === kept.asked);
    var place = here && plain(kept.place) ? kept.place : {};
    PLACE.forEach(function each(k) {
      var v = place[k];
      if (k === 'tab') { if (tabs.indexOf(v) !== -1) ui.tab = v; return; }
      // Same shape as the default, or nothing: a stale or edited store can't break the panel.
      if (/Sel$/.test(k)) { if (typeof v === 'string') ui[k] = v; return; }
      if (typeof v === typeof ui[k] && plain(v) === plain(ui[k])) ui[k] = v;
    });
    var current = versions(snapshot);
    var same = function same(id) { return id in current && plain(kept.versions) && kept.versions[id] === current[id]; };
    BY_DECISION.forEach(function each(k) {
      var rows = plain(kept.words) && plain(kept.words[k]) ? kept.words[k] : {};
      Object.keys(rows).forEach(function one(id) { if (same(id)) ui[k][id] = rows[id]; });
    });
    if (typeof kept.start === 'string') ui.startText = kept.start;
    if (typeof kept.goal === 'string') ui.goalForm = { open: true, text: kept.goal, status: null };
    var c = kept.composer;
    if (plain(c) && same(c.id) && ui.backDrafts[c.id]) ui.composer = { id: c.id, draft: ui.backDrafts[c.id], focus: false, opener: c.id, own: Boolean(c.own) };
    return here ? { focus: kept.focus in current ? kept.focus : null, scroll: plain(kept.scroll) ? kept.scroll : {} } : null;
  }

  global.OrgXPanelMemory = { save: save, restore: restore, clear: function clear() { try { store().removeItem(KEY); } catch (_) { /* memory only */ } }, KEY: KEY };
})(typeof window !== 'undefined' ? window : globalThis);
