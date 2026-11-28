/* Local Web Mercator basemap, with optional OpenStreetMap raster tiles. */
(() => {
  const size = 256;
  const mod = (n, d) => ((n % d) + d) % d;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  function mercator(lat, lng) {
    const sin = Math.sin(clamp(lat, -85.05112878, 85.05112878) * Math.PI / 180);
    return [(lng + 180) / 360, .5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
  }
  function makePath(collection) {
    const path = new Path2D();
    for (const {geometry: g} of collection.features) {
      for (const polygon of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
        for (const ring of polygon) {
          ring.forEach(([lng, lat], i) => {
            const [x, y] = mercator(lat, lng);
            if (i) path.lineTo(x, y); else path.moveTo(x, y);
          });
          path.closePath();
        }
      }
    }
    return path;
  }

  window.AtlasMap = class AtlasMap {
    constructor(element, {center, zoom, world, states, onRender}) {
      this.element = element;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'atlas-basemap';
      this.canvas.setAttribute('aria-hidden', 'true');
      element.prepend(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this.world = makePath(world);
      this.states = makePath(states);
      this.onRender = onRender;
      this.tiles = new Map();
      this.tilesEnabled = true;
      const css = getComputedStyle(element);
      this.colors = ['--land', '--border', '--stateline'].map(key => css.getPropertyValue(key).trim());
      this.setView(center, zoom);
      new ResizeObserver(() => this.schedule()).observe(element);
      this.bindInput();
    }

    get scale() { return size * 2 ** this.zoom; }
    project(lat, lng) {
      const [x, y] = mercator(lat, lng);
      return {
        x: this.width / 2 + (mod(x - this.x + .5, 1) - .5) * this.scale,
        y: this.height / 2 + (y - this.y) * this.scale
      };
    }
    setView(center, zoom = this.zoom) {
      [this.x, this.y] = mercator(...center);
      this.zoom = clamp(zoom, 2, 18);
      this.schedule();
    }
    pan(dx, dy) {
      this.x = mod(this.x - dx / this.scale, 1);
      this.y = clamp(this.y - dy / this.scale, 0, 1);
      this.schedule();
    }
    zoomBy(delta, dx = 0, dy = 0) {
      const oldScale = this.scale;
      this.zoom = clamp(this.zoom + delta, 2, 18);
      const shift = 1 / oldScale - 1 / this.scale;
      this.x = mod(this.x + dx * shift, 1);
      this.y = clamp(this.y + dy * shift, 0, 1);
      this.schedule();
    }
    setTiles(enabled) {
      this.tilesEnabled = enabled;
      this.schedule();
    }
    schedule(overlays = true) {
      this.dirty = this.dirty || overlays;
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        const update = this.dirty;
        this.dirty = false;
        this.render(update);
      });
    }
    render(overlays = true) {
      const {canvas, ctx, scale} = this;
      const w = this.width = this.element.clientWidth;
      const h = this.height = this.element.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
      if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
      const left = w / 2 - this.x * scale;
      const top = h / 2 - this.y * scale;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (let copy = Math.floor(-left / scale); left + copy * scale < w; copy++) {
        ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (left + copy * scale), dpr * top);
        ctx.fillStyle = this.colors[0];
        ctx.strokeStyle = this.colors[1];
        ctx.lineWidth = 1 / scale;
        ctx.fill(this.world, 'evenodd');
        ctx.stroke(this.world);
        ctx.strokeStyle = this.colors[2];
        ctx.lineWidth = .8 / scale;
        ctx.stroke(this.states);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Wait until a drag or wheel gesture settles before requesting new tiles.
      if (this.tilesEnabled) this.drawTiles(left, top, !this.drag && !this.wheelTimer);
      if (overlays) this.onRender();
    }
    drawTiles(left, top, allowRequests) {
      const count = 2 ** this.zoom;
      const minY = Math.max(0, Math.floor(-top / size));
      const maxY = Math.min(count, Math.ceil((this.height - top) / size));
      const minX = Math.floor(-left / size);
      const maxX = Math.ceil((this.width - left) / size);
      for (let y = minY; y < maxY; y++) {
        for (let x = minX; x < maxX; x++) {
          const key = `${this.zoom}/${mod(x, count)}/${y}`;
          let tile = this.tiles.get(key);
          if (tile) {
            this.tiles.delete(key);
            this.tiles.set(key, tile);
          } else if (allowRequests) {
            const img = new Image();
            tile = {img, ready:false};
            this.tiles.set(key, tile);
            img.onload = () => { tile.ready = true; this.schedule(false); };
            // Retain unsuccessful entries too, so redraws don't retry them.
            img.src = `https://tile.openstreetmap.org/${key}.png`;
          }
          if (tile?.ready) {
            this.ctx.drawImage(tile.img, Math.round(left + x * size), Math.round(top + y * size), size, size);
          }
        }
      }
      const limit = Math.max(256, 2 * (maxX - minX) * (maxY - minY));
      while (this.tiles.size > limit) this.tiles.delete(this.tiles.keys().next().value);
    }
    bindInput() {
      const el = this.element;
      el.addEventListener('pointerdown', e => {
        if (!e.isPrimary || e.button !== 0 || e.target.closest('button, a, [data-map-ui]')) return;
        el.focus({preventScroll:true});
        el.setPointerCapture(e.pointerId);
        this.drag = {id:e.pointerId, x:e.clientX, y:e.clientY};
      });
      el.addEventListener('pointermove', e => {
        if (this.drag?.id !== e.pointerId) return;
        this.pan(e.clientX - this.drag.x, e.clientY - this.drag.y);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      });
      el.addEventListener('lostpointercapture', e => {
        if (this.drag?.id !== e.pointerId) return;
        this.drag = null;
        this.schedule();
      });
      el.addEventListener('wheel', e => {
        if (e.ctrlKey || e.target.closest('[data-map-ui]')) return;
        e.preventDefault();
        if (!this.wheelTimer && e.deltaY) {
          const rect = el.getBoundingClientRect();
          this.zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - rect.left - this.width / 2,
            e.clientY - rect.top - this.height / 2);
        }
        clearTimeout(this.wheelTimer);
        this.wheelTimer = setTimeout(() => { this.wheelTimer = 0; this.schedule(false); }, 120);
      }, {passive:false});
      el.addEventListener('keydown', e => {
        if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
        switch (e.key) {
          case '+': case '=': this.zoomBy(1); break;
          case '-': this.zoomBy(-1); break;
          case 'ArrowLeft': this.pan(80, 0); break;
          case 'ArrowRight': this.pan(-80, 0); break;
          case 'ArrowUp': this.pan(0, 80); break;
          case 'ArrowDown': this.pan(0, -80); break;
          default: return;
        }
        e.preventDefault();
      });
    }
  };
})();
