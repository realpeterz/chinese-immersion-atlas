#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=|json/i.test(attrs))
  .map(([, , source]) => new vm.Script(source, { filename: 'index.html (inline script)' }));
assert.ok(scripts.length, 'the atlas has executable inline JavaScript');
const schools = [
  { name: 'Juniper Academy', city: 'Flagstaff', country: 'USA', language: 'Mandarin', lat: 35.2, lng: -111.65 },
  { name: 'Cedar School', city: 'Vancouver', country: 'Canada', language: 'Cantonese', lat: 49.25, lng: -123.1 },
];
const labels = { countries: [{ name: 'Test Country', lat: 38, lng: -100 }], states: [], cities: [] };

class Events {
  listeners = new Map();
  on(types, fn) {
    if (typeof types === 'object') {
      for (const [type, listener] of Object.entries(types)) this.on(type, listener);
    } else for (const type of types.split(/\s+/)) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    return this;
  }
  off(type, fn) { this.listeners.get(type)?.delete(fn); return this; }
  fire(type, details = {}) {
    const e = { type, target: this, preventDefault() {}, ...details };
    for (const fn of [...(this.listeners.get(type) || [])]) fn.call(this, e);
    this[`on${type}`]?.(e);
    return this;
  }
}

// Keep actual markup ancestry and hidden/inert attributes: an error in the
// closed school drawer is not a visible startup error.
class Element extends Events {
  constructor(tag) { super(); this.tag = tag.toLowerCase(); }
  attrs = new Map();
  children = [];
  text = '';
  value = '';
  style = { setProperty(name, value) { this[name] = value; } };
  classList = {
    contains: name => this.className.split(/\s+/).includes(name),
    toggle: (name, force = !this.classList.contains(name)) => {
      const names = new Set(this.className.split(/\s+/).filter(Boolean));
      if (force) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
      return force;
    },
    add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
    remove: (...names) => names.forEach(name => this.classList.toggle(name, false)),
  };
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(value) { this.toggleAttribute('hidden', value); }
  get inert() { return this.attrs.has('inert'); }
  set inert(value) { this.toggleAttribute('inert', value); }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === 'style') for (const [, key, val] of String(value).matchAll(/([\w-]+)\s*:\s*([^;]+)/g)) {
      this.style[key] = val.trim();
    }
  }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  toggleAttribute(name, force = !this.attrs.has(name)) {
    if (force) this.setAttribute(name, ''); else this.removeAttribute(name);
    return force;
  }
  appendChild(child) {
    if (child.tag === '#fragment') this.children.push(...child.children.splice(0));
    else this.children.push(child);
    return child;
  }
  append(...children) {
    for (const child of children) {
      if (typeof child === 'string') this.text += child;
      else this.appendChild(child);
    }
  }
  prepend(...children) { this.children.unshift(...children); }
  replaceChildren(...children) { this.textContent = ''; this.append(...children); }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.text = String(value); this.children = []; }
  get innerHTML() { return this.textContent; }
  set innerHTML(value) { this.textContent = String(value).replace(/<[^>]+>/g, ' '); }
  addEventListener(type, listener) { this.on(type, listener); }
  focus() {}
}

function* descendants(el) {
  yield el;
  for (const child of el.children) yield* descendants(child);
}
function mockDocument() {
  const documentElement = new Element('html');
  const body = documentElement.appendChild(new Element('body'));
  const stack = [body];
  const bodyMarkup = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)[1]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<!--[\s\S]*?-->/gi, '');
  for (const [token] of bodyMarkup.matchAll(/<[^>]*>|[^<]+/g)) {
    const end = token.match(/^<\/([\w-]+)/);
    const start = token.match(/^<([\w-]+)([\s\S]*?)\/?>$/);
    if (end) {
      if (stack.at(-1).tag === end[1].toLowerCase()) stack.pop();
    } else if (start) {
      const el = stack.at(-1).appendChild(new Element(start[1]));
      for (const [, name, quoted, single, unquoted] of start[2]
        .matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) {
        el.setAttribute(name, quoted ?? single ?? unquoted ?? '');
      }
      if (!/\/>$/.test(token) && !/^(input|br|img|hr|meta|link|source)$/i.test(el.tag)) stack.push(el);
    } else stack.at(-1).append(token);
  }
  return {
    body, documentElement,
    getElementById: id => [...descendants(body)].find(el => el.id === id) ?? null,
    querySelector: selector => [...descendants(body)].find(el =>
      selector.startsWith('#') ? el.id === selector.slice(1) :
        selector.startsWith('.') ? el.classList.contains(selector.slice(1)) : el.tag === selector) ?? null,
    createElement: tag => new Element(tag),
    createDocumentFragment: () => new Element('#fragment'),
  };
}

function visibleText(el) {
  if (el.hidden || el.inert || ['noscript', 'template'].includes(el.tag) ||
      el.classList.contains('sr-only') || el.style.display === 'none' || el.style.visibility === 'hidden') return '';
  return [el.text, ...el.children.map(visibleText)].join(' ');
}

function mockLeaflet(document, leaf) {
  const maps = [];
  const control = () => ({ addTo() { return this; } });
  const layer = (kind, options, pane, props) => Object.assign(new Events(), {
    kind, options: { pane, ...options }, ...props,
    addTo(map) { map.addLayer(this); return this; },
    remove() { this._map?.removeLayer(this); return this; },
    getPane(name) { return this._map?.getPane(name || this.options.pane); },
    setOpacity(value) { this.options.opacity = value; return this; },
  });
  function group(kind, initial, options) {
    let children = Array.from(initial);
    return layer(kind, options, undefined, {
      getLayers: () => children,
      addLayer(child) { children.push(child); return this; },
      addLayers(layers) { children.push(...layers); return this; },
      clearLayers() { children = []; return this; },
    });
  }
  const L = {
    map(id, options) {
      if (leaf === 'throws') throw new Error('Leaflet map constructor failed');
      const panes = {};
      const container = typeof id === 'string' ? document.getElementById(id) : id;
      assert.ok(container, 'Leaflet map container exists');
      const map = Object.assign(new Events(), {
        options, layers: new Set(), getContainer: () => container,
        createPane(name, parent = panes.mapPane || container) {
          const pane = new Element('div');
          pane.className = `leaflet-pane leaflet-${name.replace(/Pane$/, '')}-pane`;
          return panes[name] = parent.appendChild(pane);
        },
        getPane: name => panes[name || 'overlayPane'], getPanes: () => panes,
        addLayer(layer) { this.layers.add(layer); layer._map = this; return this; },
        removeLayer(layer) { this.layers.delete(layer); layer._map = null; return this; },
        hasLayer(layer) { return this.layers.has(layer); },
        setView(center, zoom) {
          const changed = zoom !== this.zoom;
          this.center = center;
          this.zoom = zoom;
          if (changed) this.fire('zoomend');
          return this;
        },
        setZoom(zoom) { return this.setView(this.center, zoom); },
        getZoom() { return this.zoom; },
        attributionControl: { addAttribution() {}, removeAttribution() {} },
      });
      for (const [name, zIndex] of Object.entries({
        mapPane: 400, tilePane: 200, overlayPane: 400, shadowPane: 500,
        markerPane: 600, tooltipPane: 650, popupPane: 700,
      })) map.createPane(name).style.zIndex = String(zIndex);
      for (const item of options?.layers || []) map.addLayer(item);
      maps.push(map);
      return map;
    },
    tileLayer: (url, options) => layer('tiles', options, 'tilePane', { url }),
    geoJSON: (data, options) => layer('geoJSON', options, 'overlayPane', { data }),
    canvas: options => layer('renderer', options, 'overlayPane'),
    svg: options => layer('renderer', options, 'overlayPane'),
    divIcon: options => ({ options }),
    marker: (latLng, options) => layer('marker', options, 'markerPane', { latLng, bindPopup() { return this; } }),
    layerGroup: (initial = []) => group('group', initial),
    markerClusterGroup: options => group('cluster', [], options),
    control: { zoom: control, layers: control },
  };
  L.geoJson = L.geoJSON;
  return { L, maps };
}

async function launch({ leaf = 'ok', school = 'ok', label = 'ok', schoolRows = schools, width = 1200 } = {}) {
  const document = mockDocument();
  const { L, maps } = mockLeaflet(document, leaf);
  const errors = [];
  const timers = new Map();
  let now = 0, timerId = 0;
  const schedule = (fn, delay = 0, ...args) => {
    timers.set(++timerId, { run: () => fn(...args), at: now + Number(delay) });
    return timerId;
  };
  const context = vm.createContext({
    document, innerWidth: width,
    ...(leaf === 'missing' ? {} : { L }),
    console: { error: (...args) => errors.push(args.map(String).join(' ')), warn() {}, log() {} },
    getComputedStyle: el => ({ zIndex: el.style.zIndex, getPropertyValue: key => el.style[key] || '' }),
    setTimeout: schedule, clearTimeout: id => timers.delete(id),
    requestAnimationFrame: fn => schedule(() => fn(now), 16),
    cancelAnimationFrame: id => timers.delete(id),
    async fetch(input) {
      const pathname = new URL(input, 'https://atlas.test/index.html').pathname;
      const resource = { '/data/schools.json': [schoolRows, school], '/data/labels.json': [labels, label] }[pathname];
      assert.ok(resource, `unexpected fetch: ${pathname}`);
      const [data, outcome] = resource;
      if (outcome === 'network') throw new TypeError(`Network error for ${pathname}`);
      return {
        ok: outcome !== '404', status: outcome === '404' ? 404 : 200,
        async json() {
          if (outcome === 'bad JSON') throw new SyntaxError(`Invalid JSON for ${pathname}`);
          return structuredClone(data);
        },
      };
    },
  });
  context.window = context;
  const before = visibleText(document.body);
  for (const script of scripts) script.runInContext(context, { timeout: 1000 });
  // Settle startup's fetch/JSON promises without advancing tile timers.
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  return {
    document, errors, before, map: maps[0],
    async advance(ms) {
      const end = now + ms;
      for (let i = 0; ; i++) {
        assert.ok(i < 100, 'simulated timers did not settle');
        const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].run();
        await settle();
      }
      now = end;
    },
  };
}

function* activeLayers(layers) {
  for (const layer of layers) {
    yield layer;
    yield* activeLayers(layer.getLayers?.() || []);
  }
}
function osmLayer(map) {
  assert.ok(map, 'Leaflet initialized');
  const layer = [...activeLayers(map.layers)].find(layer => layer.kind === 'tiles' && /openstreetmap\.org/i.test(layer.url));
  assert.ok(layer, 'OSM raster layer is attached');
  assert.equal(layer.url, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
  assert.match(layer.options.attribution, /openstreetmap\.org\/copyright/);
  return layer;
}
function assertBasemapUnderTiles(map, osm) {
  const vectors = [...activeLayers(map.layers)].filter(layer => layer.kind === 'geoJSON' &&
    layer.data?.type === 'FeatureCollection' && layer.data.features?.length > 0);
  assert.ok(vectors.length >= 2, 'Natural Earth world and state geometry is already attached');
  const tilePane = map.getPane(osm.options.pane);
  assert.ok(tilePane, 'the OSM pane exists');
  for (const vector of vectors) {
    // An explicit Leaflet renderer can override the path's own pane.
    const renderer = vector.options.renderer || map.options?.renderer;
    const pane = map.getPane(renderer?.options.pane ?? vector.options.pane);
    assert.ok(pane && pane !== tilePane, 'Natural Earth renders in a separate pane');
    const zIndex = p => Number.parseInt(p.style.zIndex ?? p.style['z-index'], 10);
    assert.ok(zIndex(pane) < zIndex(tilePane), 'Natural Earth pane stacks below the OSM tile pane');
  }
  return vectors;
}
function assertSchoolsReady({ map, document, errors }) {
  assert.ok(map, `Leaflet did not start: ${errors.join('; ')}`);
  assert.equal(document.getElementById('cnt').textContent, String(schools.length));
  const cluster = [...activeLayers(map.layers)].find(layer => layer.kind === 'cluster');
  assert.ok(cluster, 'school cluster is attached');
  const coordinates = () => cluster.getLayers().map(marker => Array.from(marker.latLng));
  assert.deepEqual(coordinates(), schools.map(s => [s.lat, s.lng]));
  const drawer = document.getElementById('listScroll');
  for (const school of schools) assert.ok(drawer.textContent.includes(school.name), 'school list is populated');
  const query = document.getElementById('q');
  query.value = schools[0].city;
  query.fire('input');
  assert.equal(document.getElementById('cnt').textContent, '1');
  assert.deepEqual(coordinates(), [[schools[0].lat, schools[0].lng]]);
  assert.ok(drawer.textContent.includes(schools[0].name));
  assert.ok(!drawer.textContent.includes(schools[1].name));
}

const startupError = /(?:could not|couldn.t|cannot|can.t|unable|fail(?:ed|ure)?)\s+(?:to\s+)?(?:load|start|initialize|display|open)|(?:map|atlas|school data|leaflet)\b[^.!\n]{0,65}\b(?:unavailable|failed|error|could not|couldn.t|cannot|can.t|not available)/i;
function assertVisibleStartupError({ document, before }) {
  assert.doesNotMatch(before, startupError, 'no startup error is visible in the initial markup');
  assert.match(visibleText(document.body).replace(/\s+/g, ' '), startupError,
    'a startup failure is explained without opening the school drawer');
}
function fireTiles(osm, ...types) {
  for (const [x, type] of types.entries()) {
    osm.fire(type, { tile: new Element('img'), coords: { x, y: 0, z: 4 } });
  }
  osm.fire('load'); // GridLayer load means settled, not necessarily successful.
}

test('school markers, count and list work while tiles are pending', async () => {
  assertSchoolsReady(await launch());
});

for (const initial of ['tileload', 'tileerror']) {
  test(`Natural Earth stays below OSM after initial ${initial} and later mixed results`, async () => {
    const app = await launch();
    const osm = osmLayer(app.map);
    const vectors = assertBasemapUnderTiles(app.map, osm); // no tile events or timers yet
    fireTiles(osm, initial);
    await app.advance(5000);
    assertSchoolsReady(app);
    assert.equal(osmLayer(app.map), osm);
    assert.deepEqual(assertBasemapUnderTiles(app.map, osm), vectors);
    app.map.setZoom(7);
    fireTiles(osm, 'tileerror', 'tileerror');
    await app.advance(5000);
    assert.equal(osmLayer(app.map), osm);
    assert.deepEqual(assertBasemapUnderTiles(app.map, osm), vectors);
    fireTiles(osm, 'tileerror', 'tileload');
    await app.advance(5000);
    assert.equal(osmLayer(app.map), osm);
    assert.deepEqual(assertBasemapUnderTiles(app.map, osm), vectors);
    assert.notEqual(Number(osm.options.opacity ?? 1), 0, 'successful tiles are not hidden');
  });
}
for (const outcome of ['404', 'network', 'bad JSON']) {
  test(`labels are optional (${outcome}) even before tiles settle`, async () => {
    const app = await launch({ label: outcome });
    assertSchoolsReady(app);
    assertBasemapUnderTiles(app.map, osmLayer(app.map));
  });
  test(`school data failure is visible (${outcome})`, async () => {
    assertVisibleStartupError(await launch({ school: outcome }));
  });
}
for (const leaf of ['missing', 'throws']) {
  test(`Leaflet startup failure is visible (${leaf})`, async () => {
    assertVisibleStartupError(await launch({ leaf }));
  });
}

test("unplaced schools are searchable without creating markers", async () => {
  const unplaced = { name: "Not Pinned", city: "Seattle", country: "USA", language: "Mandarin", lat: null, lng: null };
  const { map, document, errors } = await launch({ schoolRows: [...schools, unplaced] });
  assert.deepEqual(errors, []);
  const cluster = [...activeLayers(map.layers)].find(layer => layer.kind === "cluster");
  const count = document.getElementById("cnt");
  const drawer = document.getElementById("listScroll");
  assert.equal(count.textContent, "3");
  assert.equal(cluster.getLayers().length, 2);
  const query = document.getElementById("q");
  query.value = "Seattle";
  query.fire("input");
  assert.equal(count.textContent, "1");
  assert.equal(cluster.getLayers().length, 0);
  assert.match(drawer.textContent, /Not Pinned/);
  assert.match(drawer.textContent, /No map pin/);
});

test("the October directory loads and creates a marker only for placed schools", async () => {
  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/schools.json"), "utf8"));
  const { map, document, errors } = await launch({ schoolRows: rows });
  assert.deepEqual(errors, []);
  const cluster = [...activeLayers(map.layers)].find(layer => layer.kind === "cluster");
  const placed = rows.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  assert.equal(document.getElementById("cnt").textContent, String(rows.length));
  assert.deepEqual(cluster.getLayers().map(marker => Array.from(marker.latLng)), placed.map(s => [s.lat, s.lng]));
});

test('the starting map zoom is wider on phones', async () => {

  assert.equal((await launch({ width: 375 })).map.getZoom(), 3);

  assert.equal((await launch()).map.getZoom(), 4);

});



test('school levels filter the list, count, and pins alongside other controls', async () => {

  const fixtures = [

    { name: 'Kindergarten only', grades: '0' },

    { name: 'Full range', grades: 'K-12' },

    { name: 'Elementary and middle', grades: '1 - 6' },

    { name: 'Upper grades', grades: '8th – 9th', country: 'Canada', language: 'Cantonese', type: 'Private' },

    { name: 'High only', grades: '10th - 12th' },

    { name: 'Missing grades', grades: '' },

    { name: 'Unplaced middle', grades: '6 - 8', lat: null, lng: null },

  ].map((row, i) => ({ ...schools[0], type: "Public", lat: 30 + i, ...row }));

  const { map, document, errors } = await launch({ schoolRows: fixtures });

  assert.deepEqual(errors, []);

  const cluster = [...activeLayers(map.layers)].find(layer => layer.kind === "cluster");

  const get = id => document.getElementById(id);

  const set = (id, value) => { const el = get(id); el.value = value; el.fire("input"); };

  const results = (...indices) => {

    const expected = indices.map(i => fixtures[i]);

    assert.equal(get("cnt").textContent, String(expected.length));

    assert.equal(get("listN").textContent, `(${expected.length})`);

    const list = get("listScroll").textContent;

    for (const row of fixtures) assert.equal(list.includes(row.name), expected.includes(row), row.name);

    assert.deepEqual(cluster.getLayers().map(m => m.latLng[0]), expected.filter(row => row.lat !== null).map(row => row.lat));

  };

  results(0, 1, 2, 3, 4, 5, 6);

  set("level", "elementary"); results(0, 1, 2);

  set("level", "middle"); results(1, 2, 3, 6);

  set("level", "high"); results(1, 3, 4);

  set("scope", "INTL"); results(3);

  set("lang", "Cantonese"); results(3);

  set("type", "Public"); results();

  set("type", "Private"); results(3);

  set("q", "nonexistent"); results();

  set("q", "Upper"); results(3);

  set("level", "elementary"); results();

  set("level", ""); results(3);

});
