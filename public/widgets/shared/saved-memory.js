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

  /** A line as OrgX writes it: "Shipping day: We ship on Fridays. (not confirmed)" or "Rule about prices: …". */
  function fromLine(line) {
    var parts = /^([^:]{1,80}): (.+)$/.exec(line);
    if (!parts) return fact({ text: line });
    var about = /^Rule(?: about (.+))?$/.exec(parts[1]);
    return about ? rule({ statement: parts[2], about: about[1] })
      : fact({ label: parts[1], text: parts[2].replace(/ \(not confirmed\)$/, '') });
  }

  /** What is saved when nothing held most of the words of the question. OrgX sends lines, or whole records. */
  function fromOtherWords(saved) {
    if (!saved || typeof saved !== 'object') return [];
    var items = list(saved.items).filter(isSaved).map(fromSearch).filter(function (row) { return row.says; });
    if (items.length) return items;
    return (Array.isArray(saved.shown) ? saved.shown : []).map(words).filter(Boolean).map(fromLine);
  }

  /** Words a question is asked with. A saved line that shares only these does not answer it. */
  var ASKING = (' a about all also am an and any are as at be been but by can continue could current did do does each every find finish for from get good got great ' +
    'had happen has have he hello help her here hey hi his how i if in inspect into is it its just know latest list ll many may me might more most much must my ' +
    'need next no not now of often ok okay on only or orgx our out please re recall remember resume review said save saved say search shall should show so some ' +
    'status summarize sure tell than thank thanks that the their them then there these they this those to told up us use ve was we were what when where which ' +
    'who whom whose why will with working would yes you your ');

  function wordsOf(value) { return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []; }

  /** "shipping", "shipped" and "ships" all start with "ship". The same steps as OrgX's own search. */
  function stem(word) {
    var base = word;
    if (base.length > 5 && /ing$/.test(base)) base = base.slice(0, -3);
    else if (base.length > 4 && /(ied|ies)$/.test(base)) base = base.slice(0, -3);
    else if (base.length > 4 && /(ed|es)$/.test(base)) base = base.slice(0, -2);
    else if (base.length > 3 && /[^s]s$/.test(base)) base = base.slice(0, -1);
    if (base !== word) base = base.replace(/([^aeiouylsz])\1$/, '$1');
    return base.length > 3 ? base.replace(/[ey]$/, '') : base;
  }

  /**
   * The rows that hold a word of the question, the most of them first. A word
   * that more than a third of the rows hold says nothing: in a shop's own
   * workspace "shop" is everywhere.
   */
  function sharing(rows, question) {
    var asked = wordsOf(String(question || '').slice(0, 2000)).filter(function (word) { return (word.length > 1 || /\d/.test(word)) && ASKING.indexOf(' ' + word + ' ') < 0; }).map(stem);
    var held = rows.map(function (row) { return wordsOf(row.about + ' ' + row.says); });
    var holds = function (at, base) { return held[at].some(function (word) { return base.length > 2 ? word.indexOf(base) === 0 : word === base; }); };
    var few = Math.max(1, rows.length / 3);
    var telling = asked.filter(function (base, at) {
      return asked.indexOf(base) === at && held.filter(function (_, row) { return holds(row, base); }).length <= few;
    });
    return rows
      .map(function (row, at) { return { row: row, at: at, count: telling.filter(function (base) { return holds(at, base); }).length }; })
      .filter(function (entry) { return entry.count; })
      .sort(function (a, b) { return b.count - a.count || a.at - b.at; })
      .map(function (entry) { return entry.row; });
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

  global.OrgXSavedMemory = { fromWorkspace: fromWorkspace, fromSearch: fromSearch, fromOtherWords: fromOtherWords, sharing: sharing, isSaved: isSaved, listHtml: listHtml, summary: summary };
})(window);
