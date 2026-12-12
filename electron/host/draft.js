// Renders the listener's live draft spec into a dashed "Live draft" zone on the canvas.
// Layout is done here (not by the model) so the draft can update every few seconds and only
// the parts that changed are redrawn.

const PAD = 48;
const CHROME = 34; // space for the small "LIVE DRAFT" tag above the title
const TITLE_H = 80;
const ZONE_PAD = 24;
const ZONE_LABEL = 34;
const NODE_GAP = 52;
const TIER_GAP = 130;
const NOTE_W = 230;

const HAND = 5; // Excalifont
const MONO = 3;

// Visual vocabulary: every node kind has a fixed shape and color so diagrams read at a glance.
const KINDS = {
  actor: { shape: 'ellipse', bg: '#ffffff', stroke: '#1e1e1e', tier: 0 },
  client: { shape: 'rectangle', bg: '#d0ebff', stroke: '#1971c2', tier: 1 },
  edge: { shape: 'rectangle', bg: '#e3fafc', stroke: '#0c8599', tier: 2 },
  service: { shape: 'rectangle', bg: '#e5dbff', stroke: '#6741d9', tier: 3 },
  ai: { shape: 'rectangle', bg: '#fcc2d7', stroke: '#c2255c', tier: 3 },
  queue: { shape: 'rectangle', bg: '#ffe8cc', stroke: '#e8590c', tier: 4 },
  database: { shape: 'rectangle', bg: '#c3fae8', stroke: '#087f5b', tier: 5 },
  storage: { shape: 'rectangle', bg: '#c3fae8', stroke: '#087f5b', tier: 5 },
  cache: { shape: 'rectangle', bg: '#fff3bf', stroke: '#e67700', tier: 5 },
  external: { shape: 'rectangle', bg: '#f1f3f5', stroke: '#868e96', tier: 6, strokeStyle: 'dashed' },
  step: { shape: 'rectangle', bg: '#e7f5ff', stroke: '#1971c2' },
  decision: { shape: 'diamond', bg: '#fff3bf', stroke: '#f08c00' },
  start: { shape: 'ellipse', bg: '#d3f9d8', stroke: '#2f9e44' },
  end: { shape: 'ellipse', bg: '#ffe3e3', stroke: '#e03131' },
  card: { shape: 'rectangle', bg: '#ffffff', stroke: '#495057' },
};
const TIER_NAMES = ['Users', 'Clients', 'Edge', 'Services', 'Messaging', 'Data', 'External'];
const CARD_TINTS = ['#ffffff', '#e7f5ff', '#ebfbee', '#fff9db', '#f3f0ff', '#fff0f6'];
const EDGE_STYLES = {
  sync: { strokeColor: '#1e1e1e' },
  async: { strokeColor: '#e8590c', strokeStyle: 'dashed' },
  data: { strokeColor: '#087f5b' },
  optional: { strokeColor: '#868e96', strokeStyle: 'dotted' },
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'x';
const kindOf = (n, fallback) => (KINDS[n.kind] ? n.kind : fallback);
const textWidth = (s, size = 16) => Math.max(...String(s).split('\n').map((l) => [...l].length)) * size * 0.58;

function nodeLabel(n) {
  return n.detail ? `${n.label}\n${n.detail}` : n.label;
}

/** Lines the label wraps to inside a box of width w (Excalidraw wraps bound text to the container). */
function wrappedLines(text, w, size = 16) {
  const perLine = Math.max(8, Math.floor((w - 28) / (size * 0.56)));
  return String(text)
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].length / perLine)), 0);
}

function nodeSize(n, kind, width) {
  const label = nodeLabel(n);
  if (kind === 'decision') {
    const w = Math.max(180, Math.min(260, textWidth(n.label) + 90));
    return { w, h: Math.max(120, wrappedLines(n.label, w / 2) * 22 + 70) };
  }
  if (kind === 'start' || kind === 'end' || kind === 'actor') {
    const w = Math.max(150, Math.min(240, textWidth(label) + 60));
    return { w, h: Math.max(64, wrappedLines(label, w * 0.75) * 22 + 34) };
  }
  return { w: width, h: Math.max(64, wrappedLines(label, width) * 22 + 30) };
}

function uniformWidth(nodes) {
  const widest = Math.max(0, ...nodes.map((n) => Math.max(textWidth(n.label), textWidth(n.detail ?? '', 16)) + 40));
  return Math.round(Math.min(280, Math.max(200, widest)));
}

function validEdges(spec, ids) {
  return (spec.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
}

/** Longest-path layering; capped so cycles can't loop forever. */
function layers(nodes, edges) {
  const layer = Object.fromEntries(nodes.map((n) => [n.id, 0]));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const e of edges) {
      if (layer[e.to] < layer[e.from] + 1 && layer[e.from] + 1 < nodes.length) {
        layer[e.to] = layer[e.from] + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return layer;
}

// ---------------------------------------------------------------- layouts
// Each returns { nodes: [{ node, kind, x, y, w, h }], zones: [{ key, label, x, y, w, h, tint }], headers, edges, width, height }

/** Systems: tiers left to right (given groups, or inferred from node kinds), each a labelled zone. */
function layoutArchitecture(spec) {
  const kindFor = (n) => kindOf(n, 'service');
  const groupDefs = spec.groups ?? [];
  const tiers = [];
  const tierOf = new Map();
  const ensure = (key, label) => {
    if (!tierOf.has(key)) {
      tierOf.set(key, tiers.length);
      tiers.push({ key, label, nodes: [] });
    }
    return tiers[tierOf.get(key)];
  };
  for (const g of groupDefs) ensure(g.id, g.label ?? g.id);
  const inferred = [];
  for (const n of spec.nodes) {
    if (n.group && tierOf.has(n.group)) ensure(n.group).nodes.push(n);
    else if (n.group) ensure(n.group, n.group).nodes.push(n);
    else inferred.push(n);
  }
  // Ungrouped nodes fall into tiers by kind, ordered users → clients → … → external.
  const byTier = {};
  for (const n of inferred) (byTier[KINDS[kindFor(n)].tier ?? 3] ??= []).push(n);
  for (const t of Object.keys(byTier).sort((a, b) => a - b)) ensure(`tier-${t}`, TIER_NAMES[t]).nodes.push(...byTier[t]);
  const used = tiers.filter((t) => t.nodes.length);

  const ids = new Set(spec.nodes.map((n) => n.id));
  const edges = validEdges(spec, ids);
  // One barycenter pass so connected nodes sit at similar heights across tiers.
  const rank = new Map();
  used.forEach((t, ti) => {
    if (ti > 0) {
      const score = (n) => {
        const ns = edges.filter((e) => e.to === n.id || e.from === n.id).map((e) => rank.get(e.to === n.id ? e.from : e.to)).filter((r) => r !== undefined);
        return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : Infinity;
      };
      t.nodes.sort((a, b) => score(a) - score(b));
    }
    t.nodes.forEach((n, i) => rank.set(n.id, i));
  });

  const width = uniformWidth(spec.nodes);
  const sized = used.map((t) => t.nodes.map((n) => ({ node: n, kind: kindFor(n), ...nodeSize(n, kindFor(n), width) })));
  const tierW = sized.map((col) => Math.max(...col.map((s) => s.w)) + ZONE_PAD * 2);
  const tierH = sized.map((col) => col.reduce((a, s) => a + s.h, 0) + NODE_GAP * (col.length - 1) + ZONE_PAD * 2 + ZONE_LABEL);
  const H = Math.max(...tierH);

  const out = { nodes: [], zones: [], headers: [], edges };
  let x = 0;
  used.forEach((t, ti) => {
    const y0 = (H - tierH[ti]) / 2;
    out.zones.push({ key: t.key, label: t.label, x, y: y0, w: tierW[ti], h: tierH[ti] });
    let y = y0 + ZONE_LABEL + ZONE_PAD;
    for (const s of sized[ti]) {
      out.nodes.push({ ...s, x: x + (tierW[ti] - s.w) / 2, y });
      y += s.h + NODE_GAP;
    }
    x += tierW[ti] + TIER_GAP;
  });
  out.width = x - TIER_GAP;
  out.height = H;
  return out;
}

/** User flows: steps left to right by dependency, optional swimlanes (groups) as rows. */
function layoutFlow(spec) {
  const kindFor = (n) => kindOf(n, 'step');
  const ids = new Set(spec.nodes.map((n) => n.id));
  const edges = validEdges(spec, ids);
  const layer = layers(spec.nodes, edges);
  const laneKeys = [...new Set(spec.nodes.map((n) => n.group).filter(Boolean))];
  const lanes = laneKeys.length ? laneKeys : [null];
  const laneLabel = (k) => spec.groups?.find((g) => g.id === k)?.label ?? k;
  const width = uniformWidth(spec.nodes);
  const colCount = Math.max(...Object.values(layer)) + 1;
  const COL = width + 110;

  const out = { nodes: [], zones: [], headers: [], edges };
  const lanePadX = laneKeys.length ? 150 : 0;
  let y = 0;
  for (const lane of lanes) {
    const inLane = spec.nodes.filter((n) => (laneKeys.includes(n.group) ? n.group : lanes[0]) === lane);
    const cells = {};
    for (const n of inLane) (cells[layer[n.id]] ??= []).push({ node: n, kind: kindFor(n), ...nodeSize(n, kindFor(n), width) });
    const cellH = Object.values(cells).map((c) => c.reduce((a, s) => a + s.h, 0) + NODE_GAP * (c.length - 1));
    const laneH = Math.max(80, ...cellH) + ZONE_PAD * 2;
    for (const [col, cell] of Object.entries(cells)) {
      let cy = y + (laneH - (cell.reduce((a, s) => a + s.h, 0) + NODE_GAP * (cell.length - 1))) / 2;
      for (const s of cell) {
        out.nodes.push({ ...s, x: lanePadX + col * COL + (width - s.w) / 2, y: cy });
        cy += s.h + NODE_GAP;
      }
    }
    if (laneKeys.length) out.zones.push({ key: lane, label: laneLabel(lane), x: 0, y, w: lanePadX + colCount * COL - 110 + ZONE_PAD, h: laneH, side: true });
    y += laneH + (laneKeys.length ? 16 : 0);
  }
  out.width = lanePadX + colCount * COL - 110 + (laneKeys.length ? ZONE_PAD : 0);
  out.height = y - (laneKeys.length ? 16 : 0);
  return out;
}

/** Scope / task boards: one column per `column`, cards stacked, tinted by group. */
function layoutBoard(spec) {
  const order = [];
  const byCol = {};
  for (const n of spec.nodes) {
    const c = n.column || n.group || 'Ideas';
    if (!byCol[c]) {
      byCol[c] = [];
      order.push(c);
    }
    byCol[c].push(n);
  }
  const groups = [...new Set(spec.nodes.map((n) => n.group).filter(Boolean))];
  const width = uniformWidth(spec.nodes);
  const colW = width + ZONE_PAD * 2;
  const heights = order.map((c) => byCol[c].reduce((a, n) => a + nodeSize(n, 'card', width).h, 0) + 14 * (byCol[c].length - 1));
  const H = Math.max(...heights) + ZONE_LABEL + ZONE_PAD * 2;

  const out = { nodes: [], zones: [], headers: [], edges: [] };
  order.forEach((c, ci) => {
    const x = ci * (colW + 28);
    out.zones.push({ key: c, label: `${c}  ·  ${byCol[c].length}`, x, y: 0, w: colW, h: H });
    let y = ZONE_LABEL + ZONE_PAD;
    for (const n of byCol[c]) {
      const s = nodeSize(n, 'card', width);
      const tint = CARD_TINTS[(groups.indexOf(n.group) + 1) % CARD_TINTS.length];
      out.nodes.push({ node: n, kind: 'card', tint, x: x + ZONE_PAD, y, ...s });
      y += s.h + 14;
    }
  });
  out.width = order.length * (colW + 28) - 28;
  out.height = H;
  return out;
}

/** Schedules / roadmaps: milestones in order along a line, time label above each. */
function layoutTimeline(spec) {
  const width = uniformWidth(spec.nodes);
  const out = { nodes: [], zones: [], headers: [], edges: [] };
  spec.nodes.forEach((n, i) => {
    const x = i * (width + 70);
    if (n.column) out.headers.push({ key: `t-${n.id}`, text: n.column, x, y: 0, w: width });
    out.nodes.push({ node: n, kind: kindOf(n, 'step'), x, y: 36, ...nodeSize(n, 'step', width), w: width });
  });
  const ids = new Set(spec.nodes.map((n) => n.id));
  out.edges = validEdges(spec, ids);
  if (!out.edges.length) out.edges = spec.nodes.slice(1).map((n, i) => ({ from: spec.nodes[i].id, to: n.id }));
  out.width = spec.nodes.length * (width + 70) - 70;
  out.height = 36 + Math.max(...out.nodes.map((p) => p.h));
  return out;
}

const LAYOUTS = { architecture: layoutArchitecture, flow: layoutFlow, board: layoutBoard, timeline: layoutTimeline };

// ---------------------------------------------------------------- canvas

export class DraftBoard {
  constructor({ mcp, canvasUrl }) {
    this.mcp = mcp;
    this.canvasUrl = canvasUrl;
    this.gen = 1;
    this.reset();
  }

  reset() {
    this.rendered = new Map(); // id -> serialized element
    this.origin = null;
    this.zoneCreated = false;
    this.spec = null;
  }

  get prefix() {
    return `hh-d${this.gen}`;
  }

  get zoneIds() {
    return [`${this.prefix}-zone`, `${this.prefix}-tag`];
  }

  allIds() {
    return [...(this.zoneCreated ? this.zoneIds : []), ...this.rendered.keys()];
  }

  contentIds() {
    return [...this.rendered.keys()];
  }

  async #call(name, args) {
    const res = await this.mcp.callTool({ name, arguments: args });
    if (res.isError) throw new Error(res.content?.[0]?.text ?? `${name} failed`);
    return res;
  }

  async #pickOrigin() {
    try {
      const { elements = [] } = await fetch(`${this.canvasUrl}/api/elements`).then((r) => r.json());
      const others = elements.filter((e) => !String(e.id).startsWith(this.prefix) && !e.isDeleted);
      if (!others.length) return { x: 0, y: 0 };
      const maxX = Math.max(...others.map((e) => (e.x ?? 0) + (e.width ?? 0)));
      const minY = Math.min(...others.map((e) => e.y ?? 0));
      return { x: Math.round(maxX + 200), y: Math.round(minY) };
    } catch {
      return { x: 0, y: 0 };
    }
  }

  #desired(spec) {
    const layout = (LAYOUTS[spec.kind] ?? layoutArchitecture)(spec);
    const p = this.prefix;
    const ox = this.origin.x + PAD;
    const top = this.origin.y + CHROME + PAD;
    const oy = top + TITLE_H;
    const nodeId = (id) => `${p}-n-${slug(id)}`;
    const els = [];

    els.push({ id: `${p}-title`, type: 'text', x: ox, y: top, text: spec.title || 'Untitled', fontSize: 30, fontFamily: HAND, strokeColor: '#1e1e1e' });
    if (spec.subtitle) {
      els.push({ id: `${p}-subtitle`, type: 'text', x: ox, y: top + 42, text: spec.subtitle, fontSize: 16, fontFamily: HAND, strokeColor: '#868e96' });
    }

    // Zones first so they sit underneath everything else.
    for (const z of layout.zones) {
      els.push({
        id: `${p}-g-${slug(z.key)}`,
        type: 'rectangle',
        x: ox + z.x,
        y: oy + z.y,
        width: z.w,
        height: z.h,
        backgroundColor: '#f8f9fa',
        strokeColor: '#dee2e6',
        roughness: 0,
        strokeWidth: 1,
      });
      els.push({
        id: `${p}-gl-${slug(z.key)}`,
        type: 'text',
        x: ox + z.x + 16,
        y: oy + z.y + 12,
        text: String(z.label).toUpperCase(),
        fontSize: 13,
        fontFamily: MONO,
        strokeColor: '#868e96',
      });
    }
    for (const h of layout.headers) {
      els.push({ id: `${p}-h-${slug(h.key)}`, type: 'text', x: ox + h.x, y: oy + h.y, text: h.text, fontSize: 15, fontFamily: MONO, strokeColor: '#868e96' });
    }

    const placedById = new Map();
    for (const n of layout.nodes) {
      const style = KINDS[n.kind];
      placedById.set(n.node.id, n);
      els.push({
        id: nodeId(n.node.id),
        type: style.shape,
        x: ox + n.x,
        y: oy + n.y,
        width: n.w,
        height: n.h,
        text: nodeLabel(n.node),
        backgroundColor: n.tint ?? style.bg,
        strokeColor: style.stroke,
        strokeWidth: n.node.emphasis ? 3 : 2,
        ...(style.strokeStyle ? { strokeStyle: style.strokeStyle } : {}),
        fontSize: 16,
        fontFamily: HAND,
      });
    }

    for (const e of layout.edges) {
      const style = EDGE_STYLES[e.style] ?? EDGE_STYLES.sync;
      const label = [e.step ? `${e.step}` : '', e.label ?? ''].filter(Boolean).join('. ');
      els.push({
        id: `${p}-e-${slug(e.from)}--${slug(e.to)}`,
        type: 'arrow',
        x: 0,
        y: 0,
        startElementId: nodeId(e.from),
        endElementId: nodeId(e.to),
        strokeWidth: 2,
        ...style,
        ...(e.style === 'data' ? { endArrowhead: 'dot' } : {}),
        ...(label ? { text: label, fontSize: 14, fontFamily: HAND } : {}),
      });
    }

    // Sticky notes down the right-hand side.
    let ny = 0;
    (spec.notes ?? []).slice(0, 4).forEach((note, i) => {
      const about = note.near && placedById.get(note.near)?.node.label;
      const text = about ? `${about}: ${note.text}` : note.text;
      const h = Math.max(70, wrappedLines(text, NOTE_W) * 22 + 34);
      const id = `${p}-note-${i}`;
      els.push({
        id,
        type: 'rectangle',
        x: ox + layout.width + 90,
        y: oy + ny,
        width: NOTE_W,
        height: h,
        text,
        backgroundColor: '#fff3bf',
        strokeColor: '#fab005',
        strokeWidth: 1,
        roughness: 1,
        fontSize: 16,
        fontFamily: HAND,
      });
      ny += h + 20;
    });
    const notesW = spec.notes?.length ? NOTE_W + 90 : 0;

    return {
      els,
      width: layout.width + notesW + PAD * 2,
      height: CHROME + TITLE_H + Math.max(layout.height, ny) + PAD * 2,
    };
  }

  async render(spec) {
    if (!this.origin) this.origin = await this.#pickOrigin();
    this.spec = spec;
    const { els, width, height } = this.#desired(spec);

    const zone = {
      id: this.zoneIds[0],
      type: 'rectangle',
      x: this.origin.x,
      y: this.origin.y,
      width,
      height,
      backgroundColor: '#fffaf7',
      strokeColor: '#ff5b1f',
      strokeStyle: 'dashed',
      strokeWidth: 1,
      roughness: 0,
    };
    const tag = {
      id: this.zoneIds[1],
      type: 'text',
      x: this.origin.x + PAD,
      y: this.origin.y + 18,
      text: 'LIVE DRAFT · keep or discard',
      fontSize: 13,
      fontFamily: MONO,
      strokeColor: '#ff5b1f',
    };
    if (!this.zoneCreated) {
      await this.#call('batch_create_elements', { elements: [zone, tag] });
      this.zoneCreated = true;
    } else {
      await this.#call('update_element', { id: zone.id, width, height });
    }

    const next = new Map(els.map((e) => [e.id, JSON.stringify(e)]));
    const prev = new Map([...this.rendered].map(([id, json]) => [id, JSON.parse(json)]));
    const isZone = (id) => id.includes('-g-');
    const newZone = els.some((e) => isZone(e.id) && !prev.has(e.id)) && prev.size > 0;

    let toDelete;
    let toCreate;
    const toUpdate = [];
    if (newZone) {
      // A new zone must sit beneath existing nodes; creation order is z-order, so redraw everything.
      toDelete = [...prev.keys()];
      toCreate = els;
    } else {
      // Shapes that only moved or recolored are updated in place (bound arrows re-route on the server);
      // anything whose text or type changed is recreated, along with arrows attached to it.
      const recreated = new Set();
      for (const e of els) {
        const old = prev.get(e.id);
        if (!old || next.get(e.id) === this.rendered.get(e.id)) continue;
        if (e.startElementId || old.type !== e.type || old.text !== e.text || old.fontSize !== e.fontSize) recreated.add(e.id);
        else toUpdate.push(e);
      }
      const arrowTouches = (e) => e.startElementId && (recreated.has(e.startElementId) || recreated.has(e.endElementId));
      toCreate = els.filter((e) => !prev.has(e.id) || recreated.has(e.id) || arrowTouches(e));
      const createIds = new Set(toCreate.map((e) => e.id));
      toDelete = [...prev.keys()].filter((id) => !next.has(id) || createIds.has(id));
    }

    for (const id of toDelete) await this.#call('delete_element', { id }).catch(() => {});
    for (const e of toUpdate) {
      const { id, x, y, width: w, height: h, backgroundColor, strokeColor, strokeWidth } = e;
      await this.#call('update_element', { id, x, y, width: w, height: h, backgroundColor, strokeColor, strokeWidth }).catch(() => {});
    }
    if (toCreate.length) await this.#call('batch_create_elements', { elements: toCreate });
    this.rendered = next;
    return { created: toCreate.length, updated: toUpdate.length, deleted: toDelete.length };
  }

  /** Makes the draft permanent: drops the zone chrome and frees the next generation's ids. */
  async keep() {
    for (const id of this.zoneIds) await this.#call('delete_element', { id }).catch(() => {});
    const kept = this.contentIds();
    this.gen++;
    this.reset();
    return kept;
  }

  async discard() {
    for (const id of this.allIds()) await this.#call('delete_element', { id }).catch(() => {});
    this.gen++;
    this.reset();
  }
}
