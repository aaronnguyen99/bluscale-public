// Share-link page (docs/plans/2026-12-09-share-link.md, "The page"): opens a
// frozen, read-only snapshot of one measured floor from the token after `#`
// (or a dropped file with `#local`), replays its drawing and lists its rows.
// Formats 1-2 carry a Walls takeoff; format 3 carries any other task as its
// bottom drawer's rows (links made before the drawer carry export sheets);
// cells are already written as display strings.
// The snapshot is untrusted: its strings reach the DOM as text only, and the
// page formats no figure, it shows the strings the app wrote.
// ViewCore holds the pure helpers (loaded by node tests); the page code at
// the bottom runs only in a browser.
const ViewCore = (() => {
  const VERSION = 3                       // newest snapshot format this page reads
  const MAX_BYTES = 60 * 1024 * 1024      // unzipped snapshot cap
  const ORIGIN = 'https://wibgbtylsmfcivkxqyxc.supabase.co'
  const FUNCTION_URL = ORIGIN + '/functions/v1/share-link'
  const DR = typeof DrawReplay !== 'undefined' ? DrawReplay : require('./replay.js')

  const TEXT = {
    en: {
      loading: 'Opening the shared floor…',
      dropTitle: 'Drop a share snapshot here, or choose the file.',
      dropChoose: 'Choose a file',
      fit: 'Fit',
      fitLabel: 'Back to the measured walls',
      fitLabelAny: 'Back to the whole drawing',
      fitLabelItems: 'Back to the measured items',
      drawing: 'Drawing',
      noDrawing: 'This share has no drawing.',
      showRows: 'Show the rows',
      hideRows: 'Hide the rows',
      shared: 'Shared {when}',
      expires: 'Link works until {day}',
      totals: 'Totals',
      groups: 'Rows',
      colName: 'Name', colCount: 'Qty', colLength: 'Length (m)', colWidth: 'Width (mm)', colHeight: 'Height (m)',
      measured: 'How it was measured',
      floorHeight: 'Floor height', floorDepth: 'Floor depth', deductMode: 'Deductions',
      wallTypes: 'Wall types', billed: 'Billed', notBilled: 'Not billed', answers: 'Questions answered',
      doubts: 'Worth a second look',
      notFound: 'This link was not found. Check that the whole link was copied.',
      revoked: 'This link has been turned off by the person who shared it.',
      expired: 'This link has expired. Ask the person who shared it for a new one.',
      offline: 'Could not reach the server. Check the connection and reload the page.',
      newer: 'This share is newer than this page. Reload the page to open it.',
      oldBrowser: 'This browser is too old to open the link. Open it in an up-to-date Chrome, Safari or Edge.',
      notSnapshot: 'This file is not a BluscaleAI share snapshot.',
      tooBig: 'This share is too large to open.',
      exportExcel: 'Export Excel',
      sheetFailed: 'The Excel file could not be downloaded. Reload the page and try again.',
      noRows: 'This share has no rows.',
      moreRows: '{n} more rows are in the Excel file.',
    },
    vi: {
      loading: 'Đang mở tầng được chia sẻ…',
      dropTitle: 'Thả tệp chia sẻ vào đây, hoặc chọn tệp.',
      dropChoose: 'Chọn tệp',
      fit: 'Vừa khung',
      fitLabel: 'Về lại các tường đã đo',
      fitLabelAny: 'Về lại toàn bộ bản vẽ',
      fitLabelItems: 'Về lại các phần đã đo',
      drawing: 'Bản vẽ',
      noDrawing: 'Bản chia sẻ này không có bản vẽ.',
      showRows: 'Xem các dòng',
      hideRows: 'Thu gọn các dòng',
      shared: 'Chia sẻ lúc {when}',
      expires: 'Liên kết dùng được đến {day}',
      totals: 'Tổng hợp',
      groups: 'Các dòng',
      colName: 'Tên', colCount: 'SL', colLength: 'Dài (m)', colWidth: 'Dày (mm)', colHeight: 'Cao (m)',
      measured: 'Đã đo như thế nào',
      floorHeight: 'Chiều cao tầng', floorDepth: 'Chiều dày sàn', deductMode: 'Cách trừ',
      wallTypes: 'Loại tường', billed: 'Có tính', notBilled: 'Không tính', answers: 'Câu hỏi đã trả lời',
      doubts: 'Nên xem lại',
      notFound: 'Không tìm thấy liên kết này. Hãy kiểm tra đã sao chép đủ cả liên kết.',
      revoked: 'Người chia sẻ đã tắt liên kết này.',
      expired: 'Liên kết này đã hết hạn. Hãy nhờ người chia sẻ gửi liên kết mới.',
      offline: 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi tải lại trang.',
      newer: 'Bản chia sẻ này mới hơn trang đang mở. Hãy tải lại trang để mở.',
      oldBrowser: 'Trình duyệt này quá cũ để mở liên kết. Hãy mở bằng Chrome, Safari hoặc Edge bản mới.',
      notSnapshot: 'Tệp này không phải là bản chia sẻ của BluscaleAI.',
      tooBig: 'Bản chia sẻ này quá lớn để mở.',
      exportExcel: 'Xuất Excel',
      sheetFailed: 'Không tải được tệp Excel. Hãy tải lại trang rồi thử lại.',
      noRows: 'Bản chia sẻ này không có dòng nào.',
      moreRows: 'Còn {n} dòng nữa trong tệp Excel.',
    },
  }

  const langOf = tag => (/^vi\b/i.test(String(tag || '')) ? 'vi' : 'en')
  function t(lang, key, args) {
    let s = (TEXT[lang] && TEXT[lang][key]) || TEXT.en[key] || key
    if (args) for (const k of Object.keys(args)) s = s.replace('{' + k + '}', args[k])
    return s
  }

  // ── Loading ───────────────────────────────────────────────────────────────
  const isToken = s => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s)
  function readHash(hash) {
    const h = String(hash || '').replace(/^#/, '')
    if (h === 'local') return { mode: 'local' }
    return isToken(h) ? { mode: 'token', token: h } : { mode: 'bad' }
  }
  // The function's refusal as a sentence key.
  function refusalOf(status, code) {
    if (code === 'REVOKED') return 'revoked'
    if (code === 'EXPIRED') return 'expired'
    if (code === 'NOT_FOUND' || status === 404) return 'notFound'
    return 'offline'
  }
  // The function's answer, usable only when its URL is on the project.
  function openAnswerOk(body) {
    return !!body && typeof body.url === 'string' && body.url.startsWith(ORIGIN + '/')
  }
  // The floor's Excel file: the open answer says whether there is one (an
  // older server says nothing, which means none), and the sheet answer's URL
  // is used only when it is on the project.
  const hasSheet = body => !!body && body.sheet === true
  const sheetUrlOf = body => (openAnswerOk(body) ? body.url : null)
  // The signed URL asking storage to serve the file as an attachment.
  const downloadUrl = (url, name) => url + (url.includes('?') ? '&' : '?') + 'download=' + encodeURIComponent(name)
  // "<drawing without its extension> - <floor>.xlsx", with what a file system
  // refuses replaced; never empty.
  function sheetFileName(file, floor) {
    const clean = v => String(v == null ? '' : v).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').trim()
    const stem = clean(String(file == null ? '' : file).trim().replace(/(.)\.[^.]*$/, '$1'))
    const name = [stem, clean(floor)].filter(Boolean).join(' - ')
    return (name || 'takeoff') + '.xlsx'
  }
  const isGzip = b => !!b && b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b
  const tooBig = n => n > MAX_BYTES

  // Why a parsed document cannot be shown ('notSnapshot' / 'newer'), or null.
  function checkSnapshot(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'notSnapshot'
    if (!Number.isInteger(doc.v) || doc.v < 1) return 'notSnapshot'
    if (doc.v > VERSION) return 'newer'
    if (doc.v >= 3 && !Array.isArray(doc.sheets)) return 'notSnapshot'
    const title = doc.title
    if (!title || typeof title.file !== 'string' || typeof title.floor !== 'string') return 'notSnapshot'
    const d = doc.drawing
    if (d != null) {
      if (typeof d !== 'object' || !Number.isInteger(d.v)) return 'notSnapshot'
      if (d.v > 1) return 'newer'
      if (!Array.isArray(d.groups) || !Array.isArray(d.styles) || !Array.isArray(d.sizes)) return 'notSnapshot'
    }
    return null
  }

  // A shape the page can use without type checks; anything malformed is
  // dropped rather than trusted.
  const str = v => (typeof v === 'string' ? v : '')
  const arr = v => (Array.isArray(v) ? v : [])
  function normalize(doc) {
    const things = []
    for (const th of arr(doc.things)) {
      if (!th || typeof th.id !== 'string') continue
      const poly = arr(th.poly).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .map(p => [p[0], p[1]])
      if (poly.length < 2) continue
      things.push({ id: th.id, kind: str(th.kind), poly })
    }
    // Format 1 groups had no quantity, no line kinds and one head level; they
    // read as detail lines under level-2 heads.
    const KINDS = ['detail', 'deduct', 'note']
    const groups = arr(doc.groups).filter(g => g && typeof g === 'object').map(g => ({
      label: str(g.label), total: str(g.total), quantity: str(g.quantity),
      lines: arr(g.lines).filter(l => l && typeof l === 'object').map(l => (typeof l.head === 'string'
        ? { head: l.head, level: l.level === 1 ? 1 : 2 }
        : { name: str(l.name), count: str(l.count), length: str(l.length), width: str(l.width),
          height: str(l.height), ids: arr(l.ids).filter(id => typeof id === 'string'),
          kind: KINDS.includes(l.kind) ? l.kind : 'detail' })),
    }))
    const totals = arr(doc.totals).filter(x => x && typeof x === 'object').map(x => ({
      label: str(x.label), description: str(x.description), length: str(x.length), quantity: str(x.quantity),
    }))
    const s = doc.settings && typeof doc.settings === 'object' ? doc.settings : {}
    const settings = {
      floor_height: str(s.floor_height), floor_depth: str(s.floor_depth), deduct_mode: str(s.deduct_mode),
      wall_types: arr(s.wall_types).filter(w => w && typeof w.label === 'string')
        .map(w => ({ label: w.label, billed: w.billed === true })),
      answers: arr(s.answers).filter(a => a && typeof a.question === 'string' && typeof a.answer === 'string')
        .map(a => ({ question: a.question, answer: a.answer })),
    }
    // Format 3 sheets: string cells only, the header row count kept within
    // the rows.
    const sheets = arr(doc.sheets).filter(sh => sh && typeof sh === 'object').map(sh => {
      const rows = arr(sh.rows).filter(Array.isArray)
        .map(r => r.map(c => (typeof c === 'string' ? c : c == null ? '' : String(c))))
      const head = Number.isInteger(sh.head) && sh.head > 0 ? Math.min(sh.head, rows.length) : 0
      return { name: str(sh.name), head, rows }
    })
    // Format 3 drawer: the app's bottom drawer as text rows; kinds outside
    // the known set read as plain rows. A row's ids keep only things the link
    // carries (links made before the drawer had shapes have none).
    const DRAWER_KINDS = ['head', 'sub', 'row', 'warn', 'note']
    const known = new Set(things.map(th => th.id))
    const dr = doc.drawer && typeof doc.drawer === 'object' && !Array.isArray(doc.drawer) ? doc.drawer : null
    const drawer = dr && {
      columns: arr(dr.columns).map(str),
      rows: arr(dr.rows).filter(r => r && typeof r === 'object' && Array.isArray(r.cells))
        .map(r => ({ cells: r.cells.map(str), kind: DRAWER_KINDS.includes(r.kind) ? r.kind : 'row',
          ids: [...new Set(arr(r.ids).filter(id => typeof id === 'string' && known.has(id)))] })),
      summary: arr(dr.summary).filter(x => x && typeof x === 'object')
        .map(x => ({ k: str(x.k), v: str(x.v) })).filter(x => x.k || x.v),
      more: Number.isInteger(dr.more) && dr.more > 0 ? dr.more : 0,
    }
    return {
      v: doc.v, lang: langOf(doc.lang), made: str(doc.made),
      task: str(doc.task), task_label: str(doc.task_label), sheets, drawer,
      title: { file: str(doc.title.file), floor: str(doc.title.floor) },
      drawing: doc.drawing || null, things, groups, totals, settings,
      doubts: arr(doc.doubts).filter(d => typeof d === 'string' && d.trim()),
    }
  }

  // A date from the snapshot or the function, in the viewer's local time.
  function dateText(iso, lang, withTime) {
    const d = new Date(typeof iso === 'string' ? iso : NaN)
    if (isNaN(d.getTime())) return ''
    const o = { day: 'numeric', month: 'short', year: 'numeric' }
    if (withTime) { o.hour = '2-digit'; o.minute = '2-digit' }
    try { return d.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-GB', o) } catch (_) { return d.toISOString().slice(0, 16) }
  }

  // ── Geometry, in drawing mm ───────────────────────────────────────────────
  function polyArea(p) {
    let a = 0
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1])
    return Math.abs(a / 2)
  }
  function pointInPoly(x, y, p) {
    let inside = false
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i], [xj, yj] = p[j]
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }
  function segDist(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy
    let k = L ? ((x - a[0]) * dx + (y - a[1]) * dy) / L : 0
    k = Math.max(0, Math.min(1, k))
    return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy)
  }
  // Distance to the outline's edges; `closed` adds the closing edge.
  function edgeDist(x, y, p, closed) {
    let d = Infinity
    for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(x, y, p[i - 1], p[i]))
    if (closed && p.length > 2) d = Math.min(d, segDist(x, y, p[p.length - 1], p[0]))
    return d
  }
  // The smallest thing at (x, y) mm: inside an outline, or within `tol` mm of
  // its edge (a two-point outline is a line). Null when nothing is hit.
  function hitTest(things, x, y, tol) {
    let best = null, bestSize = Infinity
    for (const th of things) {
      const p = th.poly
      const line = p.length === 2
      const hit = (!line && pointInPoly(x, y, p)) || edgeDist(x, y, p, !line) <= tol
      if (!hit) continue
      const size = line ? Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) * 2 * tol : Math.max(polyArea(p), 1e-6)
      if (size < bestSize) { best = th; bestSize = size }
    }
    return best
  }

  // The drawer row a tapped thing lights: the line or nested line holding
  // it with the fewest other things (the piece's own line before its
  // group's), else a flagged line, else the first heading; -1 when none.
  function rowForThing(rows, id) {
    let line = -1, warn = -1, head = -1
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (!r.ids || !r.ids.includes(id)) continue
      if (r.kind === 'row' || r.kind === 'sub') { if (line < 0 || r.ids.length < rows[line].ids.length) line = i }
      else if (r.kind === 'warn') { if (warn < 0) warn = i }
      else if (r.kind === 'head' && head < 0) head = i
    }
    return line >= 0 ? line : warn >= 0 ? warn : head
  }

  // Which drawer columns hold figures (set right, as the walls rows are):
  // most of a column's filled cells in full-width lines start as a number,
  // a diameter or a count. The first column is the name.
  function numericColumns(rows, width) {
    const out = []
    const figure = c => /^[+\-−]?[Ø×]?\d/.test(c.trim())
    for (let k = 0; k < width; k++) {
      let filled = 0, figures = 0
      if (k > 0) for (const r of rows) {
        if (r.kind === 'head' || r.kind === 'note' || r.cells.length !== width || !r.cells[k]) continue
        filled++
        if (figure(r.cells[k])) figures++
      }
      out.push(filled > 0 && figures >= filled * 0.6)
    }
    return out
  }
  // The text column that takes the panel's slack and wraps (the others
  // stay on one line, so a short code is never broken): the one holding
  // the most text among the columns that are not figures.
  function wideColumn(rows, width, figures) {
    let best = 0, bestLen = -1
    for (let k = 0; k < width; k++) {
      if (figures[k]) continue
      let len = 0
      for (const r of rows) if (r.kind !== 'note' && r.cells.length === width) len += r.cells[k].length
      if (len > bestLen) { best = k; bestLen = len }
    }
    return best
  }
  // Where a row's cells sit in a table `width` wide: a row with fewer cells
  // lets its first cell span, so its last cells stay under the last titles
  // (a heading's total under the quantity column). [{ text, col, span }].
  function placeCells(cells, width) {
    const n = Math.min(cells.length, width)
    const span = width - n + 1
    return cells.slice(0, n).map((text, i) => (i === 0 ? { text, col: 0, span } : { text, col: i + span - 1, span: 1 }))
  }

  // ── View math (view = { scale, panX, panY } in CSS px, as replay.js) ─────
  // The view framing drawing-mm points in a W x H canvas, at most maxScale.
  function frameView(drawing, pts, W, H, pad, maxScale) {
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity
    const unit = { scale: 1, panX: 0, panY: 0 }
    for (const [x, y] of pts) {
      const [u, v] = DR.toScreen(drawing, unit, x, y)
      if (u < minU) minU = u; if (u > maxU) maxU = u
      if (v < minV) minV = v; if (v > maxV) maxV = v
    }
    let scale = Math.min(W * pad / Math.max(maxU - minU, 1e-9), H * pad / Math.max(maxV - minV, 1e-9))
    if (maxScale) scale = Math.min(scale, maxScale)
    return { scale, panX: W / 2 - scale * (minU + maxU) / 2, panY: H / 2 - scale * (minV + maxV) / 2 }
  }
  // The view a share opens on and Fit returns to: the counted things framed
  // with a margin, never closer than a few metres across and never further
  // out than the whole recorded sheet (`whole`, also used when nothing was
  // counted).
  function homeView(drawing, things, W, H, whole, maxScale) {
    const pts = []
    for (const th of things || []) for (const p of th.poly || []) pts.push(p)
    if (!pts.length) return { scale: whole.scale, panX: whole.panX, panY: whole.panY }
    const v = frameView(drawing, pts, W, H, 0.82, Math.min(maxScale, Math.min(W, H) / 3000))
    return v.scale > whole.scale ? v : { scale: whole.scale, panX: whole.panX, panY: whole.panY }
  }
  // Zoom by k about screen point (X, Y), the scale kept within [lo, hi].
  function zoomAbout(view, X, Y, k, lo, hi) {
    const scale = Math.min(hi, Math.max(lo, view.scale * k))
    const f = scale / view.scale
    return { scale, panX: X - f * (X - view.panX), panY: Y - f * (Y - view.panY) }
  }
  // Between two views: the scale moves evenly in log terms and the picture
  // zooms about the one point both views show at the same place, so every
  // point travels straight to where it ends. Equal scales pan straight.
  function lerpView(drawing, a, b, k, W, H) {
    const scale = Math.exp(Math.log(a.scale) + (Math.log(b.scale) - Math.log(a.scale)) * k)
    const span = b.scale - a.scale
    const f = Math.abs(span) > 1e-12 * Math.max(a.scale, b.scale) ? (scale - a.scale) / span : k
    return { scale, panX: a.panX + (b.panX - a.panX) * f, panY: a.panY + (b.panY - a.panY) * f }
  }

  // The zoom step of one wheel event. A mouse notch is one fixed step (the
  // app's), whatever delta the browser reports for it: line or page mode, or
  // a pixel delta that is a whole number of line-scroll units. A trackpad
  // pinch arrives as ctrl + wheel with small deltas and gets a strong rate;
  // a two-finger scroll zooms in proportion, one event capped.
  const WHEEL_STEP = 1.15
  const LINE_PX = 4.000244140625          // one line-scroll unit reported in pixels
  function wheelFactor(e) {
    const dy = Number(e && e.deltaY) || 0
    if (!dy) return 1
    const cap = (v, m) => Math.max(-m, Math.min(m, v))
    if (e.ctrlKey) return Math.exp(-cap(dy, 50) * 0.01)
    const lines = dy / LINE_PX
    const notch = e.deltaMode === 1 || e.deltaMode === 2 || Math.abs(dy) >= 100 ||
      Math.abs(lines - Math.round(lines)) < 1e-6
    if (notch) return dy < 0 ? WHEEL_STEP : 1 / WHEEL_STEP
    return Math.exp(-cap(dy, 100) * 0.0015)
  }

  // Whether to move the last picture during a gesture instead of replaying:
  // on when recent replays take about two frames, off again only once they
  // are clearly faster, so the two ways of drawing do not alternate.
  function slowNext(slow, recentMs) {
    return slow ? recentMs > 20 : recentMs > 32
  }

  return {
    VERSION, MAX_BYTES, ORIGIN, FUNCTION_URL, TEXT, langOf, t, isToken, readHash, refusalOf,
    openAnswerOk, hasSheet, sheetUrlOf, downloadUrl, sheetFileName, isGzip, tooBig, checkSnapshot, normalize, dateText, polyArea, pointInPoly,
    segDist, hitTest, rowForThing, numericColumns, wideColumn, placeCells, frameView, zoomAbout, lerpView, wheelFactor, slowNext,
    homeView,
  }
})()

if (typeof module !== 'undefined' && module.exports) module.exports = ViewCore

// ── The page ────────────────────────────────────────────────────────────────
if (typeof document !== 'undefined') {
  (() => {
    const C = ViewCore
    const $ = id => document.getElementById(id)
    const TAP_PX = { mouse: 5, pen: 8, touch: 10 }
    const HIT_PX = { mouse: 6, pen: 8, touch: 12 }
    const REST_MS = 80                     // crisp replay after a gesture rests
    const MAX_SCALE = 4                    // px per mm: whole-mm geometry goes soft past this
    const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches

    let lang = C.langOf(navigator.language)
    let snap = null, drawing = null, expiresAt = ''
    let sheetOn = false, linkToken = ''    // the link has the floor's Excel file
    const stats = { replays: [], frames: [], slow: false }
    window.ShareView = { stats }           // read by the dev check tool

    // A refusal carries its sentence key.
    const refusal = key => Object.assign(new Error(key), { key })

    function el(tag, cls, text) {
      const e = document.createElement(tag)
      if (cls) e.className = cls
      if (text != null) e.textContent = text
      return e
    }

    function showCard(key, withPicker) {
      $('body').hidden = true
      $('card').hidden = false
      $('card-text').textContent = C.t(lang, key)
      $('pick').hidden = !withPicker
      $('pick-text').textContent = C.t(lang, 'dropChoose')
    }

    // ── Reading ──────────────────────────────────────────────────────────────
    async function readAll(stream) {
      const reader = stream.getReader()
      const parts = []
      let n = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        n += value.byteLength
        if (C.tooBig(n)) { reader.cancel().catch(() => {}); throw refusal('tooBig') }
        parts.push(value)
      }
      const out = new Uint8Array(n)
      let o = 0
      for (const p of parts) { out.set(p, o); o += p.byteLength }
      return out
    }
    // Bytes (gzipped or plain JSON) to a checked, normalised snapshot.
    async function toSnapshot(bytes) {
      if (C.isGzip(bytes)) {
        if (typeof DecompressionStream === 'undefined') throw refusal('oldBrowser')
        try {
          bytes = await readAll(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')))
        } catch (e) { throw e.key ? e : refusal('notSnapshot') }
      } else if (C.tooBig(bytes.length)) throw refusal('tooBig')
      let doc
      try { doc = JSON.parse(new TextDecoder().decode(bytes)) } catch (_) { throw refusal('notSnapshot') }
      const bad = C.checkSnapshot(doc)
      if (bad) throw refusal(bad)
      return C.normalize(doc)
    }

    async function openToken(token) {
      if (typeof DecompressionStream === 'undefined') throw refusal('oldBrowser')
      let res, body = null
      try {
        res = await fetch(C.FUNCTION_URL, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'open', token }), credentials: 'omit', cache: 'no-store',
        })
        body = await res.json().catch(() => null)
      } catch (_) { throw refusal('offline') }
      if (!res.ok) throw refusal(C.refusalOf(res.status, body && body.code))
      if (!C.openAnswerOk(body)) throw refusal('offline')
      expiresAt = typeof body.expires_at === 'string' ? body.expires_at : ''
      sheetOn = C.hasSheet(body)
      linkToken = token
      let file
      try {
        file = await fetch(body.url, { credentials: 'omit', cache: 'no-store' })
      } catch (_) { throw refusal('offline') }
      if (!file.ok) throw refusal(file.status === 404 || file.status === 400 ? 'notFound' : 'offline')
      return toSnapshot(await readAll(file.body))
    }

    function openLocal() {
      showCard('dropTitle', true)
      const take = async f => {
        if (!f) return
        try {
          if (C.tooBig(f.size)) throw refusal('tooBig')
          await show(await toSnapshot(new Uint8Array(await f.arrayBuffer())))
        } catch (e) {
          showCard(e.key || 'notSnapshot', true)
        }
      }
      $('pick-file').addEventListener('change', e => take(e.target.files[0]))
      window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging') })
      window.addEventListener('dragleave', () => document.body.classList.remove('dragging'))
      window.addEventListener('drop', e => {
        e.preventDefault(); document.body.classList.remove('dragging')
        take(e.dataTransfer && e.dataTransfer.files[0])
      })
    }

    // ── Header and panel ─────────────────────────────────────────────────────
    function fillHeader() {
      const name = [snap.title.file, snap.title.floor, snap.task_label].filter(Boolean).join(' · ')
      document.title = (name ? name + ' — ' : '') + 'BluscaleAI'
      document.documentElement.lang = lang
      $('file').textContent = name
      $('file').title = name
      const meta = $('meta')
      meta.textContent = ''
      const made = C.dateText(snap.made, lang, true)
      if (made) meta.appendChild(el('span', null, C.t(lang, 'shared', { when: made })))
      const until = C.dateText(expiresAt, lang, false)
      if (until) meta.appendChild(el('span', null, C.t(lang, 'expires', { day: until })))
    }

    // Thing id -> the line button a tap lights: an opening's deduct row when
    // it has one (it also sits in its run's detail row), else its first row.
    const lineOf = new Map()
    const drawerRows = []                  // format 3: one <tr> per drawer row
    function fillPanel() {
      const body = $('panel-body')
      body.textContent = ''
      if (snap.v >= 3) { if (snap.drawer) fillDrawer(body); else fillSheets(body) }
      if (snap.totals.length) {
        const b = el('section', 'block')
        const head = el('div', 'bhead')
        head.appendChild(el('h2', null, C.t(lang, 'totals')))
        b.appendChild(head)
        for (const x of snap.totals) {
          const row = el('div', 'total')
          const what = el('div', 'what')
          what.appendChild(el('div', 'label', x.label))
          if (x.description) what.appendChild(el('div', 'desc', x.description))
          const nums = el('div', 'nums')
          nums.appendChild(el('div', 'len', x.length))
          if (x.quantity) nums.appendChild(el('div', 'qty', x.quantity))
          row.append(what, nums)
          b.appendChild(row)
        }
        body.appendChild(b)
      }
      const groups = snap.groups.filter(g => g.label || g.lines.length)
      if (groups.length) {
        const b = el('section', 'block')
        b.appendChild(el('h2', null, C.t(lang, 'groups')))
        const cols = el('div', 'cols')
        for (const k of ['colName', 'colCount', 'colLength', 'colWidth', 'colHeight']) cols.appendChild(el('span', null, C.t(lang, k)))
        cols.setAttribute('aria-hidden', 'true')
        b.appendChild(cols)
        for (const g of groups) {
          const head = el('div', 'ghead')
          head.append(el('span', 'glabel', g.label), el('span', 'sum', g.total))
          if (g.quantity) head.appendChild(el('span', 'qty', g.quantity))
          b.appendChild(head)
          for (const l of g.lines) {
            if (l.head !== undefined) { b.appendChild(el('div', l.level === 1 ? 'shead sub' : 'shead', l.head)); continue }
            const btn = el('button', l.kind === 'deduct' ? 'line deduct' : l.kind === 'note' ? 'line note' : 'line')
            btn.type = 'button'
            btn.setAttribute('aria-pressed', 'false')
            for (const v of [l.name, l.count, l.length, l.width, l.height]) btn.appendChild(el('span', null, v))
            btn.addEventListener('click', () => selectLine(btn, l))
            for (const id of l.ids) {
              const had = lineOf.get(id)
              if (!had || (l.kind === 'deduct' && !had.classList.contains('deduct'))) lineOf.set(id, btn)
            }
            b.appendChild(btn)
          }
        }
        body.appendChild(b)
      }
      const s = snap.settings
      const facts = [['floorHeight', s.floor_height], ['floorDepth', s.floor_depth], ['deductMode', s.deduct_mode]]
        .filter(f => f[1])
      if (facts.length || s.wall_types.length || s.answers.length) {
        const b = el('section', 'block')
        const d = el('details')
        d.appendChild(el('summary', null, C.t(lang, 'measured')))
        if (facts.length) {
          const dl = el('dl', 'facts')
          for (const [k, v] of facts) dl.append(el('dt', null, C.t(lang, k)), el('dd', null, v))
          d.appendChild(dl)
        }
        if (s.wall_types.length) {
          d.appendChild(el('p', 'sub', C.t(lang, 'wallTypes')))
          const ul = el('ul', 'plain')
          for (const w of s.wall_types) {
            const li = el('li')
            li.append(el('span', null, w.label), el('span', w.billed ? 'yes' : 'no', C.t(lang, w.billed ? 'billed' : 'notBilled')))
            ul.appendChild(li)
          }
          d.appendChild(ul)
        }
        if (s.answers.length) {
          d.appendChild(el('p', 'sub', C.t(lang, 'answers')))
          const ul = el('ul', 'plain qa')
          for (const a of s.answers) {
            const li = el('li')
            li.append(el('div', 'q', a.question), el('div', 'a', a.answer))
            ul.appendChild(li)
          }
          d.appendChild(ul)
        }
        b.appendChild(d)
        body.appendChild(b)
      }
      if (snap.doubts.length) {
        const b = el('section', 'block')
        const d = el('details')
        d.open = snap.doubts.length <= 12
        d.appendChild(el('summary', null, C.t(lang, 'doubts') + (d.open ? '' : ' (' + snap.doubts.length + ')')))
        const ul = el('ul', 'doubts')
        for (const x of snap.doubts) ul.appendChild(el('li', null, x))
        d.appendChild(ul)
        b.appendChild(d)
        body.appendChild(b)
      }
      placeSheetButton()
    }

    // Format 3 with the app's drawer: its totals lines as the Totals block,
    // then one table of its rows under the drawer's column titles, each row
    // styled by its kind (heading, nested line, flagged line, note).
    function fillDrawer(body) {
      const dr = snap.drawer
      const tb = el('section', 'block')
      const head = el('div', 'bhead')
      head.appendChild(el('h2', null, C.t(lang, 'totals')))
      tb.appendChild(head)
      for (const x of dr.summary) {
        const row = el('div', 'total')
        if (x.k) {
          const what = el('div', 'what')
          what.appendChild(el('div', 'label', x.k))
          const nums = el('div', 'nums')
          nums.appendChild(el('div', 'len', x.v))
          row.append(what, nums)
        } else row.appendChild(el('div', 'what', x.v))
        tb.appendChild(row)
      }
      body.appendChild(tb)
      const b = el('section', 'block')
      b.appendChild(el('h2', null, C.t(lang, 'groups')))
      if (!dr.rows.length) {
        b.appendChild(el('p', 'sub', C.t(lang, 'noRows')))
        body.appendChild(b)
        return
      }
      const width = Math.max(dr.columns.length, ...dr.rows.filter(r => r.kind !== 'note').map(r => r.cells.length), 1)
      const figures = C.numericColumns(dr.rows, width)
      const wide = C.wideColumn(dr.rows, width, figures)
      const cls = (col, span) => (figures[col] ? 'num' : col === wide || span > 1 ? 'wide' : null)
      const wrap = el('div', 'sheet-wrap')
      const table = el('table', width >= 5 ? 'sheet drawer dense' : 'sheet drawer')
      if (dr.columns.some(Boolean)) {
        const thead = el('thead')
        const tr = el('tr')
        for (let k = 0; k < width; k++) tr.appendChild(el('th', cls(k, 1), k < dr.columns.length ? dr.columns[k] : ''))
        thead.appendChild(tr)
        table.appendChild(thead)
      }
      const tbody = el('tbody')
      const note = text => {
        const tr = el('tr', 'k-note')
        const td = el('td', null, text)
        td.colSpan = width
        tr.appendChild(td)
        return tr
      }
      drawerRows.length = 0
      for (const r of dr.rows) {
        if (r.kind === 'note') { const tr = note(r.cells.filter(Boolean).join(' ')); drawerRows.push(tr); tbody.appendChild(tr); continue }
        const tr = el('tr', 'k-' + r.kind)
        drawerRows.push(tr)
        // A row with things on the drawing lights them, as a walls line does.
        if (r.ids.length) {
          tr.classList.add('tap')
          tr.tabIndex = 0
          tr.setAttribute('role', 'button')
          tr.setAttribute('aria-pressed', 'false')
          tr.addEventListener('click', () => selectLine(tr, r))
          tr.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectLine(tr, r) }
          })
        }
        for (const c of C.placeCells(r.cells, width)) {
          const td = el('td', cls(c.col, c.span), c.text)
          if (c.span > 1) td.colSpan = c.span
          tr.appendChild(td)
        }
        tbody.appendChild(tr)
      }
      if (dr.more) tbody.appendChild(note(C.t(lang, 'moreRows', { n: String(dr.more) })))
      table.appendChild(tbody)
      wrap.appendChild(table)
      b.appendChild(wrap)
      body.appendChild(b)
    }

    // Format 3: one block per export sheet, its header rows in <thead>, every
    // row padded to the widest; the table scrolls sideways inside its block.
    function fillSheets(body) {
      const sheets = snap.sheets.filter(sh => sh.rows.length || sh.name)
      if (!sheets.length) {
        const b = el('section', 'block')
        b.appendChild(el('div', 'bhead'))
        b.appendChild(el('p', 'sub', C.t(lang, 'noRows')))
        body.appendChild(b)
        return
      }
      const named = sheets.length > 1 || sheets[0].name
      sheets.forEach((sh, i) => {
        const b = el('section', 'block')
        if (named || (i === 0 && sheetOn)) {
          const head = el('div', 'bhead')
          head.appendChild(el('h2', null, named ? sh.name : ''))
          b.appendChild(head)
        }
        const width = sh.rows.reduce((m, r) => Math.max(m, r.length), 0)
        const wrap = el('div', 'sheet-wrap')
        const table = el('table', 'sheet')
        const part = (rows, tag, cell) => {
          const sec = el(tag)
          for (const r of rows) {
            const tr = el('tr')
            for (let k = 0; k < width; k++) tr.appendChild(el(cell, null, k < r.length ? r[k] : ''))
            sec.appendChild(tr)
          }
          return sec
        }
        if (sh.head) table.appendChild(part(sh.rows.slice(0, sh.head), 'thead', 'th'))
        table.appendChild(part(sh.rows.slice(sh.head), 'tbody', 'td'))
        wrap.appendChild(table)
        b.appendChild(wrap)
        body.appendChild(b)
      })
    }

    // ── The floor's Excel file ───────────────────────────────────────────────
    // A quiet button on the panel's first heading line, with one sentence
    // under it when the download fails.
    function placeSheetButton() {
      const body = $('panel-body')
      if (!sheetOn || body.querySelector('.sheet-btn')) return
      let head = body.querySelector('.bhead')
      if (!head) {
        const b = el('section', 'block')
        head = el('div', 'bhead')
        b.appendChild(head)
        body.prepend(b)
      }
      const btn = el('button', 'sheet-btn', C.t(lang, 'exportExcel'))
      btn.type = 'button'
      const msg = el('p', 'sheet-msg')
      msg.hidden = true
      msg.setAttribute('role', 'status')
      btn.addEventListener('click', () => downloadSheet(btn, msg))
      head.appendChild(btn)
      head.after(msg)
    }

    // Asks the function for the file's signed URL, then saves it through an
    // object URL so the file name is the page's; if that route fails, lets
    // storage serve the file as an attachment instead.
    async function downloadSheet(btn, msg) {
      btn.disabled = true
      msg.hidden = true
      try {
        let res, body = null
        try {
          res = await fetch(C.FUNCTION_URL, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'sheet', token: linkToken }), credentials: 'omit', cache: 'no-store',
          })
          body = await res.json().catch(() => null)
        } catch (_) { throw refusal('sheetFailed') }
        if (!res.ok) {
          const key = C.refusalOf(res.status, body && body.code)
          throw refusal(key === 'revoked' || key === 'expired' ? key : 'sheetFailed')
        }
        const url = C.sheetUrlOf(body)
        if (!url) throw refusal('sheetFailed')
        const name = C.sheetFileName(snap.title.file, snap.title.floor)
        let file = null
        try {
          file = await fetch(url, { credentials: 'omit', cache: 'no-store' })
          if (file.ok) {
            const href = URL.createObjectURL(await file.blob())
            const a = el('a')
            a.href = href
            a.download = name
            a.hidden = true
            document.body.appendChild(a)
            a.click()
            a.remove()
            setTimeout(() => URL.revokeObjectURL(href), 60000)
            return
          }
        } catch (_) {
          location.href = C.downloadUrl(url, name)
          return
        }
        throw refusal('sheetFailed')
      } catch (e) {
        msg.textContent = C.t(lang, e.key || 'sheetFailed')
        msg.hidden = false
      } finally {
        btn.disabled = false
      }
    }

    // ── Phone sheet ──────────────────────────────────────────────────────────
    const narrow = () => window.matchMedia('(max-width: 760px)').matches
    function sheetHeights() {
      const h = $('body').clientHeight
      return { down: Math.max(120, Math.round(h * 0.3)), up: Math.round(h * 0.82) }
    }
    function setSheet(state) {
      const panel = $('panel'), grip = $('grip')
      panel.dataset.state = state
      const hs = sheetHeights()
      panel.style.setProperty('--sheet-h', (state === 'up' ? hs.up : hs.down) + 'px')
      grip.setAttribute('aria-expanded', state === 'up' ? 'true' : 'false')
      grip.setAttribute('aria-label', C.t(lang, state === 'up' ? 'hideRows' : 'showRows'))
    }
    function wireSheet() {
      const panel = $('panel'), grip = $('grip')
      let drag = null
      grip.addEventListener('pointerdown', e => {
        drag = { y: e.clientY, h: panel.getBoundingClientRect().height, moved: false }
        grip.setPointerCapture(e.pointerId)
        panel.classList.add('dragging')
      })
      grip.addEventListener('pointermove', e => {
        if (!drag) return
        const dy = drag.y - e.clientY
        if (Math.abs(dy) > 4) drag.moved = true
        const hs = sheetHeights()
        panel.style.setProperty('--sheet-h', Math.max(hs.down, Math.min(hs.up, drag.h + dy)) + 'px')
      })
      const end = e => {
        if (!drag) return
        panel.classList.remove('dragging')
        const hs = sheetHeights(), h = panel.getBoundingClientRect().height
        const wasMoved = drag.moved
        drag = null
        if (e.type === 'pointercancel') { setSheet(panel.dataset.state); return }
        if (!wasMoved) setSheet(panel.dataset.state === 'up' ? 'down' : 'up')
        else setSheet(h > (hs.up + hs.down) / 2 ? 'up' : 'down')
      }
      grip.addEventListener('pointerup', end)
      grip.addEventListener('pointercancel', end)
      // Keyboard: the grip is a button.
      grip.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(panel.dataset.state === 'up' ? 'down' : 'up') }
      })
      window.addEventListener('resize', () => setSheet(panel.dataset.state))
      // The first height is set without the slide.
      panel.classList.add('dragging')
      setSheet('down')
      requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.remove('dragging')))
    }

    // ── Drawing ──────────────────────────────────────────────────────────────
    const canvas = $('drawing')
    const ctx = canvas.getContext('2d')
    const scene = document.createElement('canvas')   // last replay, reused while moving
    const sctx = scene.getContext('2d')
    let sceneView = null
    let W = 0, H = 0, dpr = 1
    let view = null, fitView = null, homeView = null
    let moving = false, restTimer = 0, frameReq = 0, anim = null
    let recentMs = null                    // replay time, smoothed over the last few
    let sel = null                         // { ids: Set, btn }
    const thingById = new Map()

    const sameView = (a, b) => !!a && !!b && a.scale === b.scale && a.panX === b.panX && a.panY === b.panY && a.dpr === b.dpr
    const bounds = () => ({ lo: fitView.scale / 4, hi: Math.max(MAX_SCALE, fitView.scale) })

    function syncSize() {
      const stage = $('stage')
      const w = stage.clientWidth, h = stage.clientHeight, r = window.devicePixelRatio || 1
      if (w === W && h === H && r === dpr) return
      const centre = view && W && H ? DrawReplay.toDrawing(drawing, view, W / 2, H / 2) : null
      W = w; H = h; dpr = r
      for (const c of [canvas, scene]) { c.width = Math.max(1, Math.round(W * dpr)); c.height = Math.max(1, Math.round(H * dpr)) }
      sceneView = null
      fitView = DrawReplay.fit(drawing, W, H, dpr)
      homeView = C.homeView(drawing, snap.things, W, H, fitView, MAX_SCALE)
      if (!view) view = { ...homeView }
      else if (centre) {
        const [u, v] = DrawReplay.toScreen(drawing, { scale: view.scale, panX: 0, panY: 0 }, centre[0], centre[1])
        view = { scale: view.scale, panX: W / 2 - u, panY: H / 2 - v, dpr }
      }
      view.dpr = dpr
      // Resizing clears the canvas: draw now, before this frame is painted.
      if (frameReq) { cancelAnimationFrame(frameReq); frameReq = 0 }
      frame(performance.now())
    }

    function setView(v) {
      view = { scale: v.scale, panX: v.panX, panY: v.panY, dpr }
      if (stats.slow) {
        moving = true
        clearTimeout(restTimer)
        restTimer = setTimeout(() => { moving = false; requestFrame() }, REST_MS)
      }
      requestFrame()
    }

    function requestFrame() { if (!frameReq) frameReq = requestAnimationFrame(frame) }

    function replayScene() {
      const t0 = performance.now()
      sctx.setTransform(1, 0, 0, 1, 0, 0)
      sctx.globalAlpha = 1; sctx.globalCompositeOperation = 'source-over'
      sctx.fillStyle = bgColour
      sctx.fillRect(0, 0, scene.width, scene.height)
      DrawReplay.replay(sctx, drawing, view)
      const ms = performance.now() - t0
      sceneView = { ...view }
      recentMs = recentMs == null ? ms : recentMs * 0.7 + ms * 0.3
      stats.slow = C.slowNext(stats.slow, recentMs)
      stats.replays.push({ ms, w: W, h: H, dpr, scale: view.scale })
      if (stats.replays.length > 500) stats.replays.shift()
      return ms
    }

    function frame(ts) {
      frameReq = 0
      const t0 = performance.now()
      if (anim) stepAnim(ts)
      let mode = 'same'
      if (!sameView(sceneView, view)) {
        if (!stats.slow || !moving) { replayScene(); mode = 'replay' } else mode = 'bitmap'
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = bgColour
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      if (sceneView) {
        // The last replay, moved and scaled to the current view.
        const k = view.scale / sceneView.scale
        const dx = (view.panX - k * sceneView.panX) * dpr, dy = (view.panY - k * sceneView.panY) * dpr
        if (k === 1 && dx === 0 && dy === 0) ctx.drawImage(scene, 0, 0)
        else ctx.drawImage(scene, dx, dy, scene.width * k, scene.height * k)
      }
      drawHighlight()
      stats.frames.push({ ms: performance.now() - t0, mode })
      if (stats.frames.length > 2000) stats.frames.shift()
    }

    function tracePoly(p) {
      ctx.beginPath()
      p.forEach(([x, y], i) => {
        const [X, Y] = DrawReplay.toScreen(drawing, view, x, y)
        if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y)
      })
    }
    // As the app marks a selected wall: white over a dark halo.
    function drawHighlight() {
      if (!sel || !sel.ids.size) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.lineJoin = 'round'; ctx.lineCap = 'round'
      for (const id of sel.ids) {
        const th = thingById.get(id)
        if (!th) continue
        tracePoly(th.poly)
        if (th.poly.length === 2) {
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 9; ctx.stroke()
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5; ctx.stroke()
        } else {
          ctx.closePath()
          ctx.fillStyle = 'rgba(255, 255, 255, 0.35)'; ctx.fill()
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 5; ctx.stroke()
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke()
        }
      }
    }

    function animateTo(target) {
      if (reduceMotion()) { anim = null; setView(target); return }
      anim = { from: { ...view }, to: target, t0: null, dur: 280 }
      requestFrame()
    }
    function stepAnim(ts) {
      if (anim.t0 == null) anim.t0 = ts
      const k = Math.min(1, (ts - anim.t0) / anim.dur)
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
      const v = C.lerpView(drawing, anim.from, anim.to, e, W, H)
      const done = k >= 1
      const target = anim.to
      if (done) anim = null
      view = { ...(done ? target : v), dpr }
      if (stats.slow) {
        moving = !done
        clearTimeout(restTimer)
        if (done) restTimer = setTimeout(() => { moving = false; requestFrame() }, REST_MS)
      }
      if (!done) requestFrame()
    }

    // ── Selection ────────────────────────────────────────────────────────────
    function mark(btn) {
      if (sel && sel.btn) { sel.btn.classList.remove('on'); sel.btn.setAttribute('aria-pressed', 'false') }
      if (btn) { btn.classList.add('on'); btn.setAttribute('aria-pressed', 'true') }
    }
    function clearSel() { mark(null); sel = null; requestFrame() }

    function frameIds(ids) {
      const pts = []
      for (const id of ids) { const th = thingById.get(id); if (th) pts.push(...th.poly) }
      if (!pts.length) return
      syncSize()
      // Some margin, and never closer than about 3 m across the short side.
      animateTo(C.frameView(drawing, pts, W, H, 0.75, Math.min(MAX_SCALE, Math.min(W, H) / 3000)))
    }

    function selectLine(btn, line) {
      if (sel && sel.btn === btn) { clearSel(); return }
      mark(btn)
      sel = { ids: new Set(line.ids), btn }
      requestFrame()
      if (!drawing) return
      if (narrow() && $('panel').dataset.state === 'up') {
        setSheet('down')
        // Frame once the drawing has its new height.
        setTimeout(() => frameIds(line.ids), 200)
      } else frameIds(line.ids)
    }

    function scrollPanelTo(btn) {
      const body = $('panel-body')
      const top = body.scrollTop + btn.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 3
      body.scrollTo({ top: Math.max(0, top), behavior: reduceMotion() ? 'auto' : 'smooth' })
    }

    function tapAt(X, Y, type) {
      const [x, y] = DrawReplay.toDrawing(drawing, view, X, Y)
      const hit = C.hitTest(snap.things, x, y, (HIT_PX[type] || 6) / view.scale)
      if (!hit) { clearSel(); return }
      // Drawer links light the whole row the shape belongs to.
      const rows = snap.drawer ? snap.drawer.rows : null
      const i = rows ? C.rowForThing(rows, hit.id) : -1
      const btn = rows ? (i >= 0 ? drawerRows[i] : null) : lineOf.get(hit.id) || null
      mark(btn)
      sel = { ids: new Set(i >= 0 ? rows[i].ids : [hit.id]), btn }
      if (btn) scrollPanelTo(btn)
      requestFrame()
    }

    // ── Input: pointer events only (wheel for the mouse wheel) ───────────────
    function wireInput() {
      const pts = new Map()
      let base = null                      // gesture start: view and pointer positions
      let tap = null, lastTap = null
      const local = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
      const restart = () => {
        const list = [...pts.values()]
        base = { view: { ...view }, list: list.map(p => p.slice()) }
        if (list.length === 2) {
          base.mid = [(list[0][0] + list[1][0]) / 2, (list[0][1] + list[1][1]) / 2]
          base.dist = Math.max(1, Math.hypot(list[0][0] - list[1][0], list[0][1] - list[1][1]))
        }
      }
      canvas.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        canvas.setPointerCapture(e.pointerId)
        anim = null
        pts.set(e.pointerId, local(e))
        if (pts.size === 1) tap = { at: local(e), t: performance.now(), type: e.pointerType, ok: true }
        else if (tap) tap.ok = false
        restart()
      })
      canvas.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return
        const p = local(e)
        pts.set(e.pointerId, p)
        if (tap && Math.hypot(p[0] - tap.at[0], p[1] - tap.at[1]) > (TAP_PX[tap.type] || 6)) tap.ok = false
        const list = [...pts.values()]
        if (list.length === 1 && base.list.length === 1) {
          if (tap && tap.ok) return
          setView({ scale: base.view.scale, panX: base.view.panX + p[0] - base.list[0][0], panY: base.view.panY + p[1] - base.list[0][1] })
        } else if (list.length === 2 && base.mid) {
          const mid = [(list[0][0] + list[1][0]) / 2, (list[0][1] + list[1][1]) / 2]
          const dist = Math.max(1, Math.hypot(list[0][0] - list[1][0], list[0][1] - list[1][1]))
          const { lo, hi } = bounds()
          const scale = Math.min(hi, Math.max(lo, base.view.scale * dist / base.dist))
          const anchor = DrawReplay.toDrawing(drawing, base.view, base.mid[0], base.mid[1])
          const [u, v] = DrawReplay.toScreen(drawing, { scale, panX: 0, panY: 0 }, anchor[0], anchor[1])
          setView({ scale, panX: mid[0] - u, panY: mid[1] - v })
        }
      })
      const up = e => {
        if (!pts.has(e.pointerId)) return
        pts.delete(e.pointerId)
        if (pts.size) { restart(); return }
        const t = tap
        tap = null
        if (e.type !== 'pointerup' || !t || !t.ok || performance.now() - t.t > 700) return
        const now = performance.now()
        if (lastTap && now - lastTap.t < 320 && Math.hypot(t.at[0] - lastTap.at[0], t.at[1] - lastTap.at[1]) < 30) {
          lastTap = null
          const { lo, hi } = bounds()
          animateTo(C.zoomAbout(view, t.at[0], t.at[1], 2.5, lo, hi))
          return
        }
        lastTap = { t: now, at: t.at }
        tapAt(t.at[0], t.at[1], t.type)
      }
      canvas.addEventListener('pointerup', up)
      canvas.addEventListener('pointercancel', up)
      canvas.addEventListener('wheel', e => {
        e.preventDefault()
        anim = null
        const [X, Y] = local(e)
        const { lo, hi } = bounds()
        setView(C.zoomAbout(view, X, Y, C.wheelFactor(e), lo, hi))
      }, { passive: false })
      $('fit').addEventListener('click', () => animateTo({ ...homeView }))
      new ResizeObserver(syncSize).observe($('stage'))
      window.addEventListener('resize', syncSize)
    }

    // ── Show ─────────────────────────────────────────────────────────────────
    let bgColour = '#1a1c1e'
    async function show(s) {
      snap = s
      lang = s.lang
      drawing = s.drawing
      for (const th of s.things) thingById.set(th.id, th)
      fillHeader()
      fillPanel()
      $('card').hidden = true
      $('body').hidden = false
      wireSheet()
      $('fit').textContent = C.t(lang, 'fit')
      $('fit').setAttribute('aria-label', C.t(lang, !s.things.length ? 'fitLabelAny' : s.v >= 3 ? 'fitLabelItems' : 'fitLabel'))
      canvas.setAttribute('aria-label', C.t(lang, 'drawing'))
      if (!drawing) {
        canvas.hidden = true; $('fit').hidden = true
        $('stage-note').hidden = false
        $('stage-note').textContent = C.t(lang, 'noDrawing')
        return
      }
      try {
        await DrawReplay.prepare(drawing)
      } catch (_) { throw refusal('notSnapshot') }
      if (typeof drawing.bg === 'string') { bgColour = drawing.bg; $('stage').style.backgroundColor = drawing.bg }
      wireInput()
      syncSize()
    }

    // Dev check tool hooks: a thing's centre on screen, the current view.
    window.ShareView.screenOf = id => {
      const th = thingById.get(id)
      if (!th || !view) return null
      let x = 0, y = 0
      for (const p of th.poly) { x += p[0]; y += p[1] }
      const r = canvas.getBoundingClientRect()
      const [X, Y] = DrawReplay.toScreen(drawing, view, x / th.poly.length, y / th.poly.length)
      return [r.left + X, r.top + Y]
    }
    window.ShareView.state = () => ({ view, W, H, dpr, slow: stats.slow, sel: sel ? [...sel.ids] : [] })
    window.ShareView.ids = kind => (snap ? snap.things.filter(t => !kind || t.kind === kind).map(t => t.id) : [])
    window.ShareView.lineOf = id => lineOf.has(id)
    // Format 3: the drawer row a shape lights, as its index, else -1.
    window.ShareView.rowOf = id => (snap && snap.drawer ? C.rowForThing(snap.drawer.rows, id) : -1)
    window.ShareView.redraw = () => { sceneView = null; requestFrame() }
    // Shows the Excel button with no server (and its failure sentence).
    window.ShareView.showSheet = failed => {
      sheetOn = true
      placeSheetButton()
      const msg = document.querySelector('.sheet-msg')
      if (failed && msg) { msg.textContent = C.t(lang, 'sheetFailed'); msg.hidden = false }
    }

    async function start() {
      const h = C.readHash(location.hash)
      window.addEventListener('hashchange', () => location.reload())
      if (h.mode === 'local') { openLocal(); return }
      if (h.mode === 'bad') { showCard('notFound'); return }
      showCard('loading')
      try {
        await show(await openToken(h.token))
      } catch (e) {
        showCard(e.key || 'notSnapshot')
      }
    }
    start()
  })()
}
