/**
 * One short line first, the rest one tap down.
 *
 * Records often carry a whole prompt where a name or a summary belongs. These
 * helpers pick the line a person needs to see, keep every word available
 * behind a "Details" row, and remember which rows are open when a live card
 * draws itself again.
 */
(function attachDisclosure(global) {
  'use strict';
  if (global.OrgXDisclosure) return;

  var open = {};
  var CHEVRON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  var UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  // Labels added by the system in front of a name; the card already says them.
  var LEAD_IN = /^(?:MCP delegation|Needs your answer|(?:Pace|Eli|Mark|Sage|Dana|Orion|Xandy)(?= *:))\s*:\s*/i;

  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Marks, ids and repeated headings out; line breaks kept.
  function clean(value) {
    return String(value == null ? '' : value)
      .replace(/\r/g, '')
      .replace(/!?\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
      .replace(new RegExp('\\s*[`(]?' + UUID + '[`)]?(?:\\s+—)?', 'gi'), '')
      .replace(/\*\*|__|`/g, '');
  }

  function flat(value) {
    return clean(value).replace(/^\s*#{1,6}\s+.*$/gm, '').replace(/^\s*[-*]\s+/gm, '').replace(/\s+/g, ' ').trim();
  }

  function cut(text, max) {
    if (text.length <= max) return text;
    var head = text.slice(0, max - 1);
    var space = head.lastIndexOf(' ');
    return head.slice(0, space > max * 0.6 ? space : head.length).replace(/(?:[\s,;:.(–—-]+(?:the|an?|of|for|to|and|or|with|in|on|by|as))*[\s,;:.(–—-]*$/i, '') + '…';
  }

  function firstSentence(text) {
    // An abbreviation, a decimal or an initial does not end a sentence.
    var pattern = /[.!?](?=\s+["“(]?[A-Z0-9])/g;
    var match;
    while ((match = pattern.exec(text))) {
      var before = text.slice(0, match.index);
      if (before.length < 12 || /\b(?:e\.g|i\.e|vs|Dr|Mr|Ms|Mrs|St|No|Inc|Ltd|[A-Z])$/.test(before)) continue;
      return text.slice(0, match.index + 1);
    }
    return text;
  }

  /** A name: one line, no lead-in label, no closing full stop. */
  function headline(value, max) {
    var text = flat(value).replace(LEAD_IN, '').replace(LEAD_IN, '');
    if (!text) return '';
    text = text.charAt(0).toUpperCase() + text.slice(1);
    // A name stored cut short ends in a stub ("…existing task. Yo"): drop the stub.
    var first = firstSentence(text);
    if (text.length > (max || 80) || text.length - first.length < 5) text = first.replace(/\.$/, '');
    return cut(text, max || 80);
  }

  /** One sentence for under a name, without web addresses. */
  function lead(value, max) {
    var text = flat(value).replace(/\s*https?:\/\/\S+/g, '').trim();
    var first = firstSentence(text);
    // "Dec 29 to Jan 4 sprint." alone says little: take the next sentence too.
    if (first.length < 48 && first.length < text.length) first += ' ' + firstSentence(text.slice(first.length).trim());
    return cut(first, max || 140);
  }

  /** True when the short line left words out. */
  function hasMore(value, shown) {
    var strip = function (text) { return flat(text).replace(/[.…\s]+$/, '').toLowerCase(); };
    return strip(value) !== strip(shown);
  }

  /** The whole text, laid out: headings, lists and paragraphs, never one wall. */
  function full(value) {
    var html = '';
    var list = '';
    var flush = function () { if (list) { html += '<ul>' + list + '</ul>'; list = ''; } };
    clean(value).split('\n').forEach(function (raw) {
      var line = raw.trim();
      var item = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
      if (item) { list += '<li>' + esc(item[1]) + '</li>'; return; }
      flush();
      if (!line) return;
      var heading = /^#{1,6}\s+(.*)$/.exec(line);
      if (heading) { html += '<h4>' + esc(heading[1]) + '</h4>'; return; }
      paragraphs(line).forEach(function (text) { html += '<p>' + esc(text) + '</p>'; });
    });
    flush();
    return html;
  }

  // A prompt written as one long line still reads as paragraphs.
  function paragraphs(line) {
    if (line.length <= 420) return [line];
    var out = [];
    var rest = line;
    var current = '';
    while (rest) {
      var sentence = firstSentence(rest);
      current += (current ? ' ' : '') + sentence.trim();
      rest = rest.slice(sentence.length).trim();
      if (current.length >= 220) { out.push(current); current = ''; }
    }
    if (current) out.push(current);
    return out;
  }

  /** The row that opens in place. `body` is trusted markup built by the card. */
  function more(options) {
    var id = options.id;
    if (!options.body) return '';
    var isOpen = !!open[id];
    return '<div class="ox-more"><button type="button" class="ox-more__btn" data-ox-more="' + esc(id) + '" aria-expanded="' + isOpen + '" aria-controls="ox-more-' + esc(id) + '">' +
      CHEVRON + '<span>' + esc(options.label || 'Details') + '</span>' +
      (options.hint ? '<span class="ox-more__hint">' + esc(options.hint) + '</span>' : '') + '</button>' +
      '<div class="ox-more__body" id="ox-more-' + esc(id) + '"' + (isOpen ? '' : ' hidden') + '><div class="ox-more__in">' + options.body + '</div></div></div>';
  }

  global.document.addEventListener('click', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-ox-more]') : null;
    if (!button) return;
    var id = button.getAttribute('data-ox-more');
    var panel = global.document.getElementById('ox-more-' + id);
    if (!panel) return;
    open[id] = button.getAttribute('aria-expanded') !== 'true';
    var motion = global.OrgXWidgetRuntime && global.OrgXWidgetRuntime.motion;
    if (motion && motion.setExpanded) motion.setExpanded(panel, open[id], button);
    else { panel.hidden = !open[id]; button.setAttribute('aria-expanded', String(open[id])); }
  });

  global.OrgXDisclosure = { headline: headline, lead: lead, hasMore: hasMore, full: full, more: more, reset: function () { open = {}; } };
})(window);
