// Replays a drawing recorded by the app (renderer/lib/draw-recorder.js) onto
// a 2D canvas under any pan and zoom. Sizes the recording marked screen-sized
// stay constant in pixels; drawing-sized ones scale with the view.
// Pure: no DOM lookups; the page owns the canvas and the input.
// view = { scale: px per drawing mm, panX, panY: screen px of drawing (0,0),
//          dpr: device pixel ratio }.
// A recording may carry `lod` (the app's level-of-detail thresholds): text
// and dashes too small on screen are then skipped or drawn solid, as the app
// draws them at that zoom.
const DrawReplay = (() => {
  // Same Skia overlong-path guard as the app's linework pass.
  const CHUNK_SEGS = 10000
  const decodedOf = new WeakMap()
  const tilesOf = new WeakMap()

  // Absolute coordinates for every path and text item, decoded once.
  function decode(drawing) {
    let d = decodedOf.get(drawing)
    if (d) return d
    if (!drawing || drawing.v !== 1) throw new Error('This drawing was saved in a newer format.')
    let gx = 0, gy = 0
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    const see = (x, y) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
    }
    const path = (ops, xy, arcs) => {
      const pts = new Float64Array(xy.length)
      for (let i = 0; i < xy.length; i += 2) {
        gx += xy[i]; gy += xy[i + 1]
        pts[i] = gx; pts[i + 1] = gy
        see(gx, gy)
      }
      return { ops, pts, arcs: arcs || null }
    }
    const groups = drawing.groups.map(([sid, items]) => {
      const st = drawing.styles[sid]
      let out
      if (st.k === 's' || st.k === 'f') out = items.map(it => path(it[0], it[1], it[2]))
      else if (st.k === 'c') out = items.map(it => ({ n: it[0], ...path(it[1], it[2], it[3]) }))
      else if (st.k === 'u') out = items.slice()
      else {
        out = items.map(it => {
          gx += it[0]; gy += it[1]
          see(gx, gy)
          return { x: gx, y: gy, text: it[2], ang: it[3] || 0, wf: it[4] || 1, mir: it[5] || 0 }
        })
      }
      return { st, items: out }
    })
    d = { groups, bbox: [minX, minY, maxX, maxY] }
    decodedOf.set(drawing, d)
    return d
  }

  // Only inline PNG tiles are used: a recording is untrusted input, and any
  // other URL would make the page fetch something.
  const TILE_PREFIX = 'data:image/png;base64,'
  const isTileUrl = url => typeof url === 'string' && url.startsWith(TILE_PREFIX) &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(url.slice(TILE_PREFIX.length))

  // Resolves when the pattern tiles are decoded. `loadTile(url)` may be
  // given (tests); in a browser an Image is used. A tile that is not an
  // inline PNG, or fails to decode, is left out and its fills are skipped.
  function prepare(drawing, opts = {}) {
    decode(drawing)
    const load = opts.loadTile || (url => new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('A pattern in this drawing could not be read.'))
      img.src = url
    }))
    const tiles = Array.isArray(drawing.tiles) ? drawing.tiles : []
    const one = url => isTileUrl(url) ? Promise.resolve(load(url)).catch(() => null) : Promise.resolve(null)
    return Promise.all(tiles.map(one)).then(images => {
      tilesOf.set(drawing, { images, patterns: new WeakMap() })
      return drawing
    })
  }

  // Bounding box of what was recorded, in drawing mm.
  function bounds(drawing) {
    return drawing.bbox || decode(drawing).bbox
  }

  // Drawing mm <-> screen CSS px for a view, the mapping replay draws with:
  // screen = pan + scale * R(rot) * (x, -y).
  function toScreen(drawing, view, x, y) {
    const rot = drawing.rot || 0, a = view.scale * Math.cos(rot), b = view.scale * Math.sin(rot)
    return [view.panX + a * x + b * y, view.panY + b * x - a * y]
  }
  function toDrawing(drawing, view, X, Y) {
    const rot = drawing.rot || 0, a = view.scale * Math.cos(rot), b = view.scale * Math.sin(rot)
    const dx = X - view.panX, dy = Y - view.panY, k = a * a + b * b
    return [(a * dx + b * dy) / k, (b * dx - a * dy) / k]
  }

  // Dash period on screen as the app measures it: a list the recorder
  // doubled (canvas repeats an odd-length list) counts once.
  function dashPeriod(d) {
    let sum = 0
    for (const v of d) sum += v
    const h = d.length / 2
    if (h % 2 === 1) {
      let same = true
      for (let i = 0; i < h && same; i++) same = d[i] === d[i + h]
      if (same) return sum / 2
    }
    return sum
  }

  // The view that fits the drawing into a W x H canvas (CSS px).
  function fit(drawing, W, H, dpr = 1, pad = 0.9) {
    const [x0, y0, x1, y1] = bounds(drawing)
    const rot = drawing.rot || 0, c = Math.cos(rot), s = Math.sin(rot)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
      const u = c * x + s * y, v = s * x - c * y
      if (u < minX) minX = u; if (u > maxX) maxX = u
      if (v < minY) minY = v; if (v > maxY) maxY = v
    }
    const scale = Math.min(W * pad / Math.max(maxX - minX, 1e-9), H * pad / Math.max(maxY - minY, 1e-9))
    return {
      scale,
      panX: W / 2 - scale * (minX + maxX) / 2,
      panY: H / 2 - scale * (minY + maxY) / 2,
      dpr,
    }
  }

  function replay(ctx, drawing, view, opts = {}) {
    const d = decode(drawing)
    const s = view.scale, dpr = view.dpr || 1
    const rot = drawing.rot || 0, cos = Math.cos(rot), sin = Math.sin(rot)
    const panX = view.panX, panY = view.panY
    const a = s * cos, b = s * sin
    const sizes = drawing.sizes
    const size = id => { const z = sizes[id]; return z[1] ? z[0] * s : z[0] }
    const scaled = id => !!sizes[id][1]
    const lod = drawing.lod || null
    const minTextPx = opts.minTextPx || 0
    const tiles = tilesOf.get(drawing)

    function trace(p, from, to) {
      const { ops, pts, arcs } = p
      let k = from === 0 ? 0 : p.ptIndex[from], ai = from === 0 ? 0 : p.arcIndex[from]
      for (let i = from; i < to; i++) {
        const op = ops[i]
        if (op === 'Z') { ctx.closePath(); continue }
        const x = pts[k], y = pts[k + 1]
        const X = panX + a * x + b * y, Y = panY + b * x - a * y
        if (op === 'M') { ctx.moveTo(X, Y); k += 2 }
        else if (op === 'L') { ctx.lineTo(X, Y); k += 2 }
        else if (op === 'A') {
          ctx.arc(X, Y, size(arcs[ai]), arcs[ai + 1], arcs[ai + 2], !!arcs[ai + 3])
          ai += 4; k += 2
        } else if (op === 'C' || op === 'Q') {
          const n = op === 'C' ? 3 : 2
          const q = []
          for (let j = 0; j < n; j++) {
            const xx = pts[k + 2 * j], yy = pts[k + 2 * j + 1]
            q.push(panX + a * xx + b * yy, panY + b * xx - a * yy)
          }
          if (n === 3) ctx.bezierCurveTo(q[0], q[1], q[2], q[3], q[4], q[5])
          else ctx.quadraticCurveTo(q[0], q[1], q[2], q[3])
          k += 2 * n
        }
      }
    }

    // Chunk starts at subpath boundaries, so no subpath is split.
    function chunks(p) {
      if (p.cuts) return p.cuts
      const cuts = [0]
      p.ptIndex = {}; p.arcIndex = {}
      let segs = 0, k = 0, ai = 0
      for (let i = 0; i < p.ops.length; i++) {
        const op = p.ops[i]
        if (op === 'M' && segs >= CHUNK_SEGS) { cuts.push(i); p.ptIndex[i] = k; p.arcIndex[i] = ai; segs = 0 }
        if (op === 'Z') continue
        if (op !== 'M') segs++
        k += op === 'C' ? 6 : op === 'Q' ? 4 : 2
        if (op === 'A') ai += 4
      }
      cuts.push(p.ops.length)
      p.cuts = cuts
      return cuts
    }

    function fillStyleOf(c) {
      if (typeof c === 'string') return c
      if (!tiles) throw new Error('Call prepare(drawing) before replaying a drawing with patterns.')
      if (!tiles.images[c.t]) return null
      // Patterns belong to the context that made them.
      let byKey = tiles.patterns.get(ctx)
      if (!byKey) { byKey = new Map(); tiles.patterns.set(ctx, byKey) }
      const key = c.t + '|' + c.r
      let pat = byKey.get(key)
      if (!pat) { pat = ctx.createPattern(tiles.images[c.t], c.r); byKey.set(key, pat) }
      if (!pat) return null
      const k = size(c.s), ca = Math.cos(c.ang) * k, sa = Math.sin(c.ang) * k
      const fy = c.flip ? -1 : 1
      const ox = panX + a * c.o[0] + b * c.o[1], oy = panY + b * c.o[0] - a * c.o[1]
      const m = [ca, sa, -sa * fy, ca * fy, ox, oy]
      if (pat && typeof pat.setTransform === 'function') {
        pat.setTransform(typeof DOMMatrix !== 'undefined'
          ? new DOMMatrix(m) : { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] })
      }
      return pat
    }

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    let depth = 0
    for (const { st, items } of d.groups) {
      if (st.k === 's') {
        ctx.strokeStyle = st.c
        ctx.lineWidth = size(st.w)
        ctx.lineCap = st.cap; ctx.lineJoin = st.join; ctx.miterLimit = st.ml
        ctx.globalAlpha = st.a; ctx.globalCompositeOperation = st.op
        let dash = st.d ? st.d.map(size) : null
        // A drawing-sized dash too fine to see is stroked solid, as the app does.
        if (dash && lod && lod.dash > 0 && st.d.some(scaled) && dashPeriod(dash) < lod.dash) dash = null
        ctx.setLineDash(dash || [])
        ctx.lineDashOffset = dash ? size(st.do) : 0
        for (const p of items) {
          const cuts = chunks(p)
          for (let i = 0; i + 1 < cuts.length; i++) {
            ctx.beginPath(); trace(p, cuts[i], cuts[i + 1]); ctx.stroke()
          }
        }
      } else if (st.k === 'f') {
        const fill = fillStyleOf(st.c)
        if (!fill) continue
        ctx.fillStyle = fill
        ctx.globalAlpha = st.a; ctx.globalCompositeOperation = st.op
        for (const p of items) {
          ctx.beginPath(); trace(p, 0, p.ops.length); ctx.fill(st.rule)
        }
      } else if (st.k === 'c') {
        for (const p of items) {
          ctx.save(); depth++
          ctx.beginPath(); trace(p, 0, p.ops.length); ctx.clip(st.rule)
        }
      } else if (st.k === 'u') {
        for (const n of items) while (depth > n) { ctx.restore(); depth-- }
      } else if (st.k === 't') {
        const px = size(st.s)
        if (px < minTextPx) continue
        // Drawing-sized text below the app's threshold is hidden at this zoom.
        if (lod && lod.text > 0 && scaled(st.s) && px < lod.text) continue
        ctx.font = st.f.replace('{}', String(px))
        ctx.textAlign = st.al; ctx.textBaseline = st.bl
        ctx.globalAlpha = st.a; ctx.globalCompositeOperation = st.op
        if (st.st) { ctx.strokeStyle = st.c; ctx.lineWidth = size(st.w); ctx.lineJoin = st.j || 'miter' }
        else ctx.fillStyle = st.c
        for (const t of items) {
          const X = panX + a * t.x + b * t.y, Y = panY + b * t.x - a * t.y
          if (t.ang || t.wf !== 1 || t.mir) {
            ctx.save()
            ctx.translate(X, Y)
            if (t.ang) ctx.rotate(t.ang)
            if (t.wf !== 1 || t.mir) ctx.scale(t.wf, t.mir ? -1 : 1)
            if (st.st) ctx.strokeText(t.text, 0, 0); else ctx.fillText(t.text, 0, 0)
            ctx.restore()
          } else if (st.st) ctx.strokeText(t.text, X, Y)
          else ctx.fillText(t.text, X, Y)
        }
      }
    }
    while (depth > 0) { ctx.restore(); depth-- }
    ctx.restore()
  }

  return { replay, prepare, bounds, fit, decode, toScreen, toDrawing, dashPeriod, isTileUrl }
})()

if (typeof window !== 'undefined') window.DrawReplay = DrawReplay
if (typeof module !== 'undefined' && module.exports) module.exports = DrawReplay
