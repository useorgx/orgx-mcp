/**
 * Who an owner is, and how a widget shows them.
 *
 *   OrgXAgentIdentity.resolveAgentKey('Engineering-Agent')   -> 'eli'
 *   OrgXAgentIdentity.profile('launch_captain')              -> { key: 'mark', name: 'Mark', role: 'Marketing' }
 *   OrgXAgentIdentity.plain('sales-agent needs …')           -> 'Sage needs …', without record ids
 *   OrgXAgentIdentity.isSystem('OrgX System')                -> true
 *   OrgXAgentIdentity.avatar({ agent, name, size })          -> '<ox-avatar …>'
 *   OrgXAgentIdentity.agentCard({ agent, name, size, state, task, updatedAt, label })
 *                                                            -> '<ox-agent-card …>' (agents) or the avatar
 *
 * Avatars are the original headshots (kit photo mode). Never an empty circle:
 * a known agent gets their photo and hue ring, OrgX/system/automatic owners
 * (or no owner) get the OrgX mark, and anyone else their initials.
 *
 * Matching is whole words only, so "Developer" or "Scope" never resolve to an
 * agent by accident.
 */
(function attachAgentIdentity(global) {
  var AGENTS = [
    { key: 'pace', name: 'Pace', role: 'Product', words: ['pace', 'product', 'product-agent', 'product_agent', 'product_orchestrator'] },
    { key: 'eli', name: 'Eli', role: 'Engineering', words: ['eli', 'engineering', 'engineering-agent', 'engineering_agent', 'engineering_autopilot'] },
    { key: 'mark', name: 'Mark', role: 'Marketing', words: ['mark', 'marketing', 'marketing-agent', 'marketing_agent', 'launch_captain'] },
    { key: 'sage', name: 'Sage', role: 'Sales', words: ['sage', 'sales', 'sales-agent', 'sales_agent', 'pipeline_intelligence'] },
    { key: 'orion', name: 'Orion', role: 'Operations', words: ['orion', 'operations', 'ops', 'operations-agent', 'operations_agent', 'control_tower'] },
    { key: 'dana', name: 'Dana', role: 'Design', words: ['dana', 'design', 'design-agent', 'design_agent', 'design_codex'] },
    { key: 'xandy', name: 'Xandy', role: 'Orchestrator', words: ['xandy', 'orchestrator', 'orchestrator-agent', 'orchestrator_agent', 'xandy_orchestrator'] },
  ];
  var BY_KEY = {};
  AGENTS.forEach(function (agent) { BY_KEY[agent.key] = agent; });

  var SYSTEM = /^(orgx([\s_-]*(system|agent|automation|bot))?|system|automation|automatic|auto|scheduler)$/i;

  function resolveAgentKey() {
    for (var i = 0; i < arguments.length; i += 1) {
      var value = arguments[i];
      if (typeof value !== 'string' || !value.trim()) continue;
      var tokens = value.toLowerCase().split(/[^a-z0-9_-]+/).filter(Boolean);
      for (var a = 0; a < AGENTS.length; a += 1) {
        for (var t = 0; t < tokens.length; t += 1) {
          if (AGENTS[a].words.indexOf(tokens[t]) !== -1) return AGENTS[a].key;
        }
      }
    }
    return null;
  }

  /** { key, name, role } for an agent name, id, domain or headshot stem; null for anyone else. */
  function profile() {
    var key = resolveAgentKey.apply(null, arguments);
    if (!key) return null;
    var agent = BY_KEY[key];
    return { key: key, name: agent.name, role: agent.role };
  }

  /** OrgX itself (system, automation) rather than a person or agent; empty counts as OrgX. */
  function isSystem(value) {
    if (value === null || value === undefined) return true;
    var text = String(value).trim();
    return !text || SYSTEM.test(text);
  }

  /** Avatar form for a widget state: asking needs the person, working runs, verifying checks proof. */
  function formForState(state) {
    switch (state) {
      case 'needs_you':
      case 'held':
      case 'paused_for_input':
        return 'asking';
      case 'running':
      case 'queued':
      case 'sending':
        return 'working';
      case 'verifying':
        return 'verifying';
      case 'succeeded':
      case 'confirmed':
        return 'proactive';
      default:
        return 'base';
    }
  }

  /**
   * Display sizes (the kit's <ox-avatar> presets): inline beside text, row in
   * list rows, header in card headers. Smaller than inline and a headshot is
   * no longer a recognizable face.
   */
  var SIZES = { inline: 28, row: 32, header: 40 };

  /** A preset name passes through (the kit sizes it); pixels are kept, never below inline. */
  function sizeAttr(size) {
    if (SIZES[size]) return size;
    var px = Math.round(Number(size));
    return px >= SIZES.inline ? String(px) : 'inline';
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  function attrs(map) {
    var out = '';
    Object.keys(map).forEach(function (name) {
      var value = map[name];
      if (value === null || value === undefined || value === '') return;
      out += ' ' + name + '="' + esc(value) + '"';
    });
    return out;
  }

  /**
   * '<ox-avatar>' for an owner. options: agent (key, name, id or domain),
   * name (display name), size ('inline' 28 (default) | 'row' 32 | 'header' 40,
   * or px of at least 28), form (kept for the rendered
   * set; photo mode ignores it), className.
   */
  function avatar(options) {
    var o = options || {};
    var who = profile(o.agent, o.name);
    var base = { class: o.className, size: sizeAttr(o.size), form: o.form };
    if (who) {
      base.agent = who.key;
      base.name = who.name;
    } else if (isSystem(o.agent) && isSystem(o.name)) {
      base.agent = 'system';
      base.name = 'OrgX';
    } else {
      base.name = String(o.name || o.agent).trim();
    }
    return '<ox-avatar' + attrs(base) + '></ox-avatar>';
  }

  /**
   * '<ox-agent-card>' for an agent: the avatar as a button that reveals name,
   * role, state, current task and "Open in OrgX". Anyone who is not one of the
   * seven agents gets the plain avatar (and label), since there is nothing
   * more to reveal. options: agent, name, size, role, state (kit state chip),
   * statusLabel, detail, updatedAt (-> "updated 2m ago" when no detail), task,
   * href (default: the agent's desk), label (trusted HTML beside the avatar),
   * className.
   */
  function agentCard(options) {
    var o = options || {};
    var who = profile(o.agent, o.name);
    var label = o.label || '';
    if (!who) return avatar(o) + label;
    var time = global.OrgXTime;
    var linkBuilder = global.OrgXLinks;
    var detail = o.detail || (o.updatedAt && time && time.relative(o.updatedAt) ? 'updated ' + time.relative(o.updatedAt, { inline: true }) : '');
    return (
      '<ox-agent-card' +
      attrs({
        class: o.className,
        agent: who.key,
        name: who.name,
        role: o.role || who.role,
        size: sizeAttr(o.size),
        state: o.state,
        'status-label': o.statusLabel,
        detail: detail,
        task: o.task,
        href: o.href || (linkBuilder ? linkBuilder.agent(who.key) : ''),
      }) +
      '>' + label + '</ox-agent-card>'
    );
  }

  // Standalone previews (a widget opened directly, not inside a host) read the
  // headshots from this deployment's public/avatars/agents/photo, as they
  // already do for the rendered set; in a host the kit default
  // (mcp.useorgx.com) applies. The kit loads before this file.
  (function useLocalPhotosWhenStandalone() {
    try {
      var config = global.OrgXElements && global.OrgXElements.avatarConfig;
      var framed = global.parent && global.parent !== global;
      if (!config || framed || global.openai || !/^https?:$/.test(global.location.protocol)) return;
      config.photoBaseUrl = new URL('../avatars/agents/photo', global.location.href).toString().replace(/\/$/, '');
    } catch (_) {
      // Keep the default.
    }
  })();

  /**
   * The OrgX mark: the 3D ribbon master (orgx/public/orgx-logo.png) at 128px
   * as WebP, inlined so no widget fetches it. There is no vector source for
   * the mark; the kit's avatar fallback draws an approximation of it as paths,
   * so every <ox-avatar> that stands for OrgX itself (system, automation, no
   * owner) swaps that drawing for the real mark once it renders.
   */
  var MARK_SRC = 'data:image/webp;base64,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';
  function markImg(size) {
    var px = Math.max(12, Math.round(Number(size) || 22));
    return '<img class="ox-mark" src="' + MARK_SRC + '" width="' + px + '" height="' + px + '" alt="" decoding="async">';
  }
  function installRealMark() {
    var registry = global.customElements;
    var Avatar = registry && registry.get ? registry.get('ox-avatar') : null;
    if (!Avatar || !Avatar.prototype || typeof Avatar.prototype._render !== 'function' || Avatar.prototype._orgxMark) return;
    var render = Avatar.prototype._render;
    Avatar.prototype._render = function renderWithMark() {
      var out = render.apply(this, arguments);
      try {
        var shadow = this.shadowRoot;
        var wrap = shadow && shadow.querySelector('.a');
        var slot = shadow && shadow.querySelector('.f');
        // The kit hides every <img> of a mark-kind avatar (its photo slot); the inline display wins over that.
        if (wrap && slot && wrap.getAttribute('data-kind') === 'mark' && !slot.querySelector('img.ox-mark')) {
          slot.innerHTML = '<img class="ox-mark" src="' + MARK_SRC + '" alt="" decoding="async" style="display:block;width:72%;height:72%;border-radius:0;background:none;object-fit:contain">';
        }
      } catch (_) { /* the drawn fallback stays */ }
      return out;
    };
    Avatar.prototype._orgxMark = true;
  }
  installRealMark();

  var UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  var AGENT_SLUG = /\b(?:(?:the|an?)\s+)?(?:agent\s+)?(product|engineering|marketing|sales|operations|design|orchestrator)[-_]agent\b/gi;

  /**
   * Stored prose as a person reads it: agents by name, and no record ids or
   * digests. Links, `quoted code` and commands are passed through untouched,
   * because someone may have to run or open them exactly as written.
   */
  function plain(text) {
    return String(text === null || text === undefined ? '' : text)
      .split(/(`[^`]*`|https?:\/\/\S+)/)
      .map(function part(piece, index) {
        if (index % 2) return piece;
        return piece
          // "deployed as <commit>" and "blocked by <id>" still need a noun.
          .replace(new RegExp('\\b(as|at|to|from|by|with|on|for)\\s+' + UUID + '\\b', 'gi'), '$1 another item')
          .replace(/\b(as|at|to|from|by|with|on|for)\s+(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,64}\b/g, '$1 a saved version')
          .replace(new RegExp('\\s*[(\\[]\\s*(?:id\\s*[:=]?\\s*)?' + UUID + '\\s*[)\\]]', 'gi'), '')
          .replace(new RegExp('[ \\t]*[:#]?[ \\t]*\\b' + UUID + '\\b', 'gi'), '')
          .replace(/[ \t]*[:#]?[ \t]*\b(?:sha256[:-])?(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,64}\b/g, '')
          .replace(AGENT_SLUG, function named(match, role) { return profile(role).name; });
      })
      .join('');
  }

  global.OrgXAgentIdentity = {
    plain: plain,
    markSrc: MARK_SRC,
    markImg: markImg,
    SIZES: SIZES,
    AGENTS: AGENTS.map(function (agent) { return { key: agent.key, name: agent.name, role: agent.role }; }),
    resolveAgentKey: resolveAgentKey,
    profile: profile,
    isSystem: isSystem,
    formForState: formForState,
    avatar: avatar,
    agentCard: agentCard,
  };
})(window);
