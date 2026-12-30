/**
 * What a person told their AI apps, in their own words.
 *
 * Whichever app hears a fact or a rule saves it, and every connected app reads
 * it back. A row gives the sentence first and, beside it, the app it came
 * from, because that is how a person sees that what they told one app reached
 * this one. The workspace card draws everything saved; search draws what
 * matched the question.
 */
(function attachSavedMemory(global) {
  'use strict';
  if (global.OrgXSavedMemory) return;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }
  function words(value) { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; }
  function list(value) { return Array.isArray(value) ? value.filter(function (item) { return item && typeof item === 'object'; }) : []; }
  function age(value) {
    var at = value ? new Date(value) : null;
    return at && !isNaN(at.getTime()) ? global.OrgXTime.relative(at, { inline: true }) : '';
  }

  function fact(item) {
    var was = item.replaced && typeof item.replaced === 'object' ? words(item.replaced.text) : '';
    return { kind: 'fact', says: words(item.text), about: words(item.label), by: words(item.saved_by), at: item.updated_at || null,
      confirmed: item.confirmed === true, old: item.check_again === true, was: was };
  }
  function rule(item) {
    return { kind: 'rule', says: words(item.statement), about: words(item.about), by: words(item.saved_by), at: null, confirmed: false, old: false, was: '' };
  }

  /** The workspace read: newest facts first, then the rules, which carry no date. */
  function fromWorkspace(memory) {
    if (!memory || typeof memory !== 'object') return null;
    var time = function (row) { var at = Date.parse(row.at); return isNaN(at) ? 0 : at; };
    var facts = list(memory.facts).map(fact).filter(function (row) { return row.says; });
    var rules = list(memory.rules).map(rule).filter(function (row) { return row.says; });
    facts.sort(function (a, b) { return time(b) - time(a); });
    return {
      rows: facts.concat(rules),
      facts: Math.max(Number(memory.facts_total) || 0, facts.length),
      rules: Math.max(Number(memory.rules_total) || 0, rules.length),
    };
  }

  /** One search result of type fact or rule. */
  function fromSearch(item) {
    if (item.type === 'rule') {
      return rule({ statement: item.title, about: words(item.summary).replace(/^About (.*)\.$/, '$1'), saved_by: item.saved_by });
    }
    return fact({ text: item.summary, label: item.title, saved_by: item.saved_by, updated_at: item.created_at,
      confirmed: item.status === 'confirmed', check_again: item.check_again });
  }
  function isSaved(item) { return Boolean(item) && (item.type === 'fact' || item.type === 'rule'); }

  /** What is saved but uses other words than the question. An older API sends lines only. */
  function fromOtherWords(saved) {
    if (!saved || typeof saved !== 'object') return [];
    var items = list(saved.items).filter(isSaved).map(fromSearch).filter(function (row) { return row.says; });
    if (items.length) return items;
    return (Array.isArray(saved.shown) ? saved.shown : []).map(words).filter(Boolean).map(function (line) { return fact({ text: line }); });
  }

  function rowHtml(row) {
    var under = [
      row.kind === 'rule' ? 'Rule' + (row.about ? ' about ' + row.about : '') : row.about,
      row.confirmed ? 'confirmed by you' : '',
      row.was ? 'was “' + row.was + '”' : '',
      row.old ? 'may be out of date' : '',
    ].filter(Boolean).join(' · ');
    var when = age(row.at);
    return '<li class="sm-row"><span class="sm-says">' + esc(row.says) + '</span>' +
      (row.by || when ? '<span class="sm-from">' + (row.by ? '<b>from ' + esc(row.by) + '</b>' : '') + (when ? '<span>' + esc(when) + '</span>' : '') + '</span>' : '') +
      (under ? '<span class="sm-under">' + esc(under) + '</span>' : '') + '</li>';
  }

  /** The rows, with everything past `limit` one tap down. */
  function listHtml(rows, options) {
    var limit = options && options.limit || rows.length;
    // Folding one row away costs a tap and saves nothing.
    if (rows.length === limit + 1) limit = rows.length;
    var rest = rows.slice(limit);
    return '<ul class="sm-list">' + rows.slice(0, limit).map(rowHtml).join('') + '</ul>' +
      (rest.length ? '<div class="sm-rest">' + global.OrgXDisclosure.more({
        id: options.id || 'saved', label: 'Show ' + rest.length + ' more',
        body: '<ul class="sm-list">' + rest.map(rowHtml).join('') + '</ul>',
      }) + '</div>' : '');
  }

  function join(names) {
    return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  /** "3 facts and 1 rule, saved from ChatGPT, Claude and Gemini". */
  function summary(saved) {
    var count = join([
      saved.facts ? saved.facts + (saved.facts === 1 ? ' fact' : ' facts') : '',
      saved.rules ? saved.rules + (saved.rules === 1 ? ' rule' : ' rules') : '',
    ].filter(Boolean));
    var apps = saved.rows.map(function (row) { return row.by; }).filter(function (name, i, all) { return name && all.indexOf(name) === i; });
    // A long list of apps says less than how many there are.
    return count + (apps.length > 4 ? ', saved from ' + apps.length + ' apps' : apps.length ? ', saved from ' + join(apps) : '');
  }

  global.OrgXSavedMemory = { fromWorkspace: fromWorkspace, fromSearch: fromSearch, fromOtherWords: fromOtherWords, isSaved: isSaved, listHtml: listHtml, summary: summary };
})(window);
