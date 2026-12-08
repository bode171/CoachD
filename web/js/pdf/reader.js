// Kleiner PDF-Leser ohne Bibliotheken: Objekte, Streams (Flate), Seiteninhalte.
// Liefert pro Seite Textstücke mit Position, gefüllte Flächen und Bilder –
// genug, um Pläne aus anderen Programmen (CoachThem) zu übernehmen.
// Koordinaten der Ergebnisse: Punkte, Ursprung oben links.

export class PdfError extends Error {}

class Name { constructor(name) { this.name = name; } }
class Ref { constructor(num, gen) { this.num = num; this.gen = gen; } }
class PdfStr { constructor(bin) { this.bin = bin; } }   // Bytes als latin1-Zeichenkette
class Op { constructor(op) { this.op = op; } }
class Stream { constructor(dict, start, end) { this.dict = dict; this.start = start; this.end = end; } }

const isName = (v, n) => v instanceof Name && (n === undefined || v.name === n);

function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));

// ── Lexer / Parser ──────────────────────────────────────────────────────

class Lexer {
  constructor(s, pos = 0) { this.s = s; this.pos = pos; }

  skip() {
    const s = this.s;
    for (;;) {
      const c = s.charCodeAt(this.pos);
      if (WS.has(c)) { this.pos++; continue; }
      if (c === 0x25) { // % Kommentar
        while (this.pos < s.length && s[this.pos] !== '\n' && s[this.pos] !== '\r') this.pos++;
        continue;
      }
      return;
    }
  }

  word() {
    const s = this.s;
    const start = this.pos;
    while (this.pos < s.length) {
      const c = s.charCodeAt(this.pos);
      if (WS.has(c) || DELIM.has(c)) break;
      this.pos++;
    }
    return s.slice(start, this.pos);
  }

  /** Nächster Wert; Operatoren (in Inhalts-Streams) als Op. undefined am Ende. */
  value() {
    this.skip();
    const s = this.s;
    if (this.pos >= s.length) return undefined;
    const c = s[this.pos];
    if (c === '/') {
      this.pos++;
      return new Name(this.word().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
    }
    if (c === '[') {
      this.pos++;
      const arr = [];
      for (;;) {
        this.skip();
        if (s[this.pos] === ']') { this.pos++; return arr; }
        if (this.pos >= s.length) return arr;
        arr.push(this.value());
      }
    }
    if (c === '<' && s[this.pos + 1] === '<') {
      this.pos += 2;
      const dict = {};
      for (;;) {
        this.skip();
        if (s[this.pos] === '>' && s[this.pos + 1] === '>') { this.pos += 2; return dict; }
        if (this.pos >= s.length) return dict;
        const key = this.value();
        const val = this.value();
        if (key instanceof Name) dict[key.name] = val;
      }
    }
    if (c === '<') {
      const end = s.indexOf('>', this.pos);
      let hex = s.slice(this.pos + 1, end).replace(/[^0-9a-fA-F]/g, '');
      if (hex.length % 2) hex += '0';
      this.pos = end + 1;
      let bin = '';
      for (let i = 0; i < hex.length; i += 2) bin += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
      return new PdfStr(bin);
    }
    if (c === '(') return new PdfStr(this.literal());
    if (c === ']' || c === '>' || c === ')' || c === '{' || c === '}') { this.pos++; return this.value(); }
    const w = this.word();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // „12 0 R“ ist ein Verweis
      const m = /^\s+(\d+)\s+R(?=[\s/<>[\]()%]|$)/.exec(s.slice(this.pos, this.pos + 24));
      if (m && /^\d+$/.test(w)) { this.pos += m[0].length; return new Ref(Number(w), Number(m[1])); }
      return Number(w);
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    if (!w) { this.pos++; return this.value(); }
    return new Op(w);
  }

  literal() {
    const s = this.s;
    let depth = 0;
    let out = '';
    this.pos++;
    while (this.pos < s.length) {
      const ch = s[this.pos++];
      if (ch === '\\') {
        const n = s[this.pos++];
        const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
        if (n in map) out += map[n];
        else if (n >= '0' && n <= '7') {
          let oct = n;
          while (oct.length < 3 && s[this.pos] >= '0' && s[this.pos] <= '7') oct += s[this.pos++];
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
        } else if (n === '\r') { if (s[this.pos] === '\n') this.pos++; } else if (n !== '\n') out += n;
      } else if (ch === '(') { depth++; out += ch; } else if (ch === ')') {
        if (depth === 0) break;
        depth--;
        out += ch;
      } else out += ch;
    }
    return out;
  }
}

// ── Streams ─────────────────────────────────────────────────────────────

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } catch (err) {
    if (!total) throw err; // Daten hinter dem Ende sind harmlos
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** PNG-Prädiktoren (Predictor ≥ 10) rückgängig machen. */
function unpredict(data, parms) {
  const predictor = parms?.Predictor ?? 1;
  if (predictor < 10) return data;
  const colors = parms.Colors ?? 1;
  const bpc = parms.BitsPerComponent ?? 8;
  const columns = parms.Columns ?? 1;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)];
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const raw = data[src + i];
      const left = i >= bpp ? out[dst + i - bpp] : 0;
      const up = r > 0 ? out[dst - rowLen + i] : 0;
      const ul = r > 0 && i >= bpp ? out[dst - rowLen + i - bpp] : 0;
      let v = raw;
      if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left); const pb = Math.abs(p - up); const pc = Math.abs(p - ul);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      }
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

// ── Dokument ────────────────────────────────────────────────────────────

export class PdfDocument {
  constructor(bytes) {
    this.bytes = bytes;
    this.s = latin1(bytes);
    this.objects = new Map();
    this.cache = new Map();
    if (!this.s.startsWith('%PDF') && this.s.indexOf('%PDF') < 0) throw new PdfError('Das ist keine PDF-Datei.');
    this.scan();
  }

  /** Alle „n g obj“ suchen (unabhängig von der xref-Tabelle, spätere Fassungen gewinnen). */
  scan() {
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    let m;
    while ((m = re.exec(this.s))) {
      this.objects.set(Number(m[1]), { pos: m.index + m[0].length });
    }
    // Trailer
    let trailer = {};
    const ti = this.s.lastIndexOf('trailer');
    if (ti >= 0) trailer = new Lexer(this.s, ti + 7).value() ?? {};
    this.trailer = trailer;
  }

  async init() {
    // Objekt-Streams (PDF 1.5) auflösen
    for (const [num, entry] of [...this.objects]) {
      const obj = this.raw(num, entry);
      if (obj instanceof Stream && isName(obj.dict.Type, 'ObjStm')) {
        const data = latin1(await this.decode(obj));
        const n = this.get(obj.dict.N) ?? 0;
        const first = this.get(obj.dict.First) ?? 0;
        const head = data.slice(0, first).trim().split(/\s+/).map(Number);
        for (let i = 0; i < n; i++) {
          const onum = head[i * 2];
          if (!this.objects.has(onum)) this.objects.set(onum, { value: new Lexer(data, first + head[i * 2 + 1]).value() });
        }
      }
      // xref-Stream liefert den Trailer
      if (obj instanceof Stream && isName(obj.dict.Type, 'XRef') && !this.trailer.Root) this.trailer = obj.dict;
    }
    if (this.trailer.Encrypt) throw new PdfError('Die PDF ist verschlüsselt und kann nicht gelesen werden.');
    if (!this.trailer.Root) {
      for (const [num, entry] of this.objects) {
        const v = this.raw(num, entry);
        if (v && typeof v === 'object' && isName(v.Type, 'Catalog')) { this.trailer.Root = new Ref(num, 0); break; }
      }
    }
    return this;
  }

  raw(num, entry = this.objects.get(num)) {
    if (!entry) return null;
    if ('value' in entry) return entry.value;
    if (this.cache.has(num)) return this.cache.get(num);
    const lex = new Lexer(this.s, entry.pos);
    let value = lex.value();
    lex.skip();
    if (this.s.startsWith('stream', lex.pos) && value && typeof value === 'object') {
      let start = lex.pos + 6;
      if (this.s[start] === '\r') start++;
      if (this.s[start] === '\n') start++;
      let len = value.Length;
      if (len instanceof Ref) {
        const target = this.objects.get(len.num);
        len = target && target.pos !== entry.pos ? new Lexer(this.s, target.pos).value() : null;
      }
      let end = typeof len === 'number' ? start + len : -1;
      if (end < 0 || this.s.slice(end, end + 30).indexOf('endstream') < 0) end = this.s.indexOf('endstream', start);
      value = new Stream(value, start, end);
    }
    this.cache.set(num, value);
    return value;
  }

  /** Verweise auflösen. */
  get(v) {
    let guard = 0;
    while (v instanceof Ref && guard++ < 32) v = this.raw(v.num);
    return v;
  }

  async decode(stream) {
    let data = this.bytes.subarray(stream.start, stream.end);
    let filters = this.get(stream.dict.Filter);
    let parms = this.get(stream.dict.DecodeParms);
    if (!filters) return data;
    if (!Array.isArray(filters)) { filters = [filters]; parms = [parms]; }
    for (let i = 0; i < filters.length; i++) {
      const f = this.get(filters[i])?.name;
      const p = this.get(Array.isArray(parms) ? parms[i] : parms);
      if (f === 'FlateDecode' || f === 'Fl') data = unpredict(await inflate(data), p);
      else if (f === 'ASCIIHexDecode' || f === 'AHx') {
        const hex = latin1(data).replace(/[^0-9a-fA-F]/g, '');
        const out = new Uint8Array(hex.length >> 1);
        for (let k = 0; k < out.length; k++) out[k] = parseInt(hex.substr(k * 2, 2), 16);
        data = out;
      } else if (f === 'DCTDecode' || f === 'DCT') return { jpeg: data };
      else throw new PdfError(`PDF-Filter ${f} wird nicht unterstützt.`);
    }
    return data;
  }

  pages() {
    const out = [];
    const walk = (node, inherited) => {
      node = this.get(node);
      if (!node) return;
      const inh = {
        Resources: node.Resources ?? inherited.Resources,
        MediaBox: node.MediaBox ?? inherited.MediaBox,
      };
      if (isName(node.Type, 'Pages') || node.Kids) {
        for (const kid of this.get(node.Kids) ?? []) walk(kid, inh);
      } else out.push({ dict: node, ...inh });
    };
    const root = this.get(this.trailer.Root);
    walk(root?.Pages, {});
    return out;
  }

  /** Inhalt einer Seite auswerten. */
  async readPage(index) {
    const page = this.pages()[index];
    const box = (this.get(page.MediaBox) ?? [0, 0, 612, 792]).map((v) => this.get(v));
    const height = box[3] - box[1];
    const width = box[2] - box[0];
    const result = { width, height, texts: [], fills: [], images: [] };
    const contents = this.get(page.dict.Contents);
    const parts = Array.isArray(contents) ? contents : [contents];
    let src = '';
    for (const p of parts) {
      const st = this.get(p);
      if (st instanceof Stream) src += `${latin1(await this.decode(st))}\n`;
    }
    const toTop = [1, 0, 0, -1, -box[0], box[3]];
    await new ContentReader(this, result).run(src, this.get(page.Resources) ?? {}, toTop);
    return result;
  }

  /** Bild-XObject → { width, height, rgba } oder { jpeg }. */
  async image(ref) {
    const st = this.get(ref);
    if (!(st instanceof Stream)) return null;
    const d = st.dict;
    const data = await this.decode(st);
    const width = this.get(d.Width);
    const height = this.get(d.Height);
    if (data.jpeg) return { width, height, jpeg: data.jpeg };
    const bpc = this.get(d.BitsPerComponent) ?? 8;
    let cs = this.get(d.ColorSpace);
    if (Array.isArray(cs)) cs = isName(this.get(cs[0]), 'ICCBased') ? { icc: this.get(cs[1]) } : this.get(cs[0]);
    let comps = 3;
    if (cs?.icc) comps = this.get(cs.icc.dict.N) ?? 3;
    else if (isName(cs, 'DeviceGray') || isName(cs, 'CalGray')) comps = 1;
    else if (isName(cs, 'DeviceCMYK')) comps = 4;
    else if (isName(cs, 'Indexed')) return null;
    if (bpc !== 8) return null;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0, p = 0; i < width * height; i++, p += comps) {
      let r; let g; let b;
      if (comps === 1) r = g = b = data[p];
      else if (comps === 4) {
        const k = data[p + 3];
        r = 255 - Math.min(255, data[p] + k); g = 255 - Math.min(255, data[p + 1] + k); b = 255 - Math.min(255, data[p + 2] + k);
      } else { r = data[p]; g = data[p + 1]; b = data[p + 2]; }
      rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
    }
    const smask = this.get(d.SMask);
    if (smask instanceof Stream && this.get(smask.dict.Width) === width && this.get(smask.dict.Height) === height) {
      const alpha = await this.decode(smask);
      if (!alpha.jpeg) for (let i = 0; i < width * height; i++) rgba[i * 4 + 3] = alpha[i];
    }
    return { width, height, rgba };
  }

  async info() {
    const info = this.get(this.trailer.Info) ?? {};
    const text = (v) => (this.get(v) instanceof PdfStr ? decodeTextString(this.get(v).bin) : '');
    return { producer: text(info.Producer), creator: text(info.Creator), title: text(info.Title) };
  }
}

function decodeTextString(bin) {
  if (bin.startsWith('\xfe\xff')) {
    let s = '';
    for (let i = 2; i + 1 < bin.length; i += 2) s += String.fromCharCode((bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1));
    return s;
  }
  return bin;
}

// ── Schriften ───────────────────────────────────────────────────────────

const WIN_ANSI_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';

function parseCMap(src) {
  const map = new Map();
  const hex = (h) => parseInt(h, 16);
  const uni = (h) => {
    let s = '';
    for (let i = 0; i + 3 < h.length; i += 4) s += String.fromCharCode(hex(h.substr(i, 4)));
    return s;
  };
  for (const block of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(hex(m[1]), uni(m[2]));
  }
  for (const block of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = hex(m[1]);
      const hi = hex(m[2]);
      if (m[3].startsWith('[')) {
        const list = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => uni(x[1]));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, list[c - lo]);
      } else {
        const base = m[3].slice(1, -1);
        const start = uni(base);
        for (let c = lo; c <= hi && c - lo < 65536; c++) {
          map.set(c, start.slice(0, -1) + String.fromCharCode(start.charCodeAt(start.length - 1) + (c - lo)));
        }
      }
    }
  }
  return map;
}

async function loadFont(doc, ref) {
  const f = doc.get(ref) ?? {};
  const base = doc.get(f.BaseFont)?.name ?? '';
  const font = { name: base.replace(/^[A-Z]{6}\+/, ''), twoByte: false, widths: new Map(), dw: 1000, toUni: null };
  const tu = doc.get(f.ToUnicode);
  if (tu instanceof Stream) font.toUni = parseCMap(latin1(await doc.decode(tu)));
  if (isName(doc.get(f.Subtype), 'Type0')) {
    font.twoByte = /-H$|-V$/.test(doc.get(f.Encoding)?.name ?? 'Identity-H');
    const desc = doc.get((doc.get(f.DescendantFonts) ?? [])[0]) ?? {};
    font.dw = doc.get(desc.DW) ?? 1000;
    const w = doc.get(desc.W) ?? [];
    for (let i = 0; i < w.length;) {
      const first = doc.get(w[i]);
      const next = doc.get(w[i + 1]);
      if (Array.isArray(next)) {
        next.forEach((v, k) => font.widths.set(first + k, doc.get(v)));
        i += 2;
      } else {
        const last = next;
        const v = doc.get(w[i + 2]);
        for (let c = first; c <= last; c++) font.widths.set(c, v);
        i += 3;
      }
    }
  } else {
    const first = doc.get(f.FirstChar) ?? 0;
    (doc.get(f.Widths) ?? []).forEach((v, k) => font.widths.set(first + k, doc.get(v)));
    font.dw = 500;
  }
  return font;
}

function decodeText(font, bin) {
  const glyphs = [];
  const step = font.twoByte ? 2 : 1;
  for (let i = 0; i + step - 1 < bin.length; i += step) {
    const code = step === 2 ? (bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1) : bin.charCodeAt(i);
    let ch = font.toUni?.get(code);
    if (ch === undefined) {
      if (font.twoByte) ch = '';
      else if (code >= 0x80 && code < 0xa0) ch = WIN_ANSI_HIGH[code - 0x80];
      else ch = String.fromCharCode(code);
    }
    glyphs.push({ code, ch, w: (font.widths.get(code) ?? font.dw) / 1000 });
  }
  return glyphs;
}

// ── Inhalts-Stream ──────────────────────────────────────────────────────

const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

class ContentReader {
  constructor(doc, out) {
    this.doc = doc;
    this.out = out;
    this.fonts = new Map();
  }

  async font(resources, name) {
    const ref = this.doc.get(resources.Font)?.[name];
    const key = ref instanceof Ref ? `r${ref.num}` : `n${name}`;
    if (!this.fonts.has(key)) this.fonts.set(key, await loadFont(this.doc, ref));
    return this.fonts.get(key);
  }

  async run(src, resources, ctm, depth = 0) {
    const doc = this.doc;
    const lex = new Lexer(src);
    let gs = { ctm, fill: [0, 0, 0] };
    const stack = [];
    let ops = [];
    let path = null; // Bounding-Box der aktuellen Pfade
    const ts = { font: null, size: 0, tm: [1, 0, 0, 1, 0, 0], tlm: [1, 0, 0, 1, 0, 0], tl: 0, tc: 0, tw: 0, th: 1 };
    const addPt = (x, y) => {
      const [px, py] = apply(gs.ctm, x, y);
      if (!path) path = { x0: px, y0: py, x1: px, y1: py };
      else {
        path.x0 = Math.min(path.x0, px); path.y0 = Math.min(path.y0, py);
        path.x1 = Math.max(path.x1, px); path.y1 = Math.max(path.y1, py);
      }
    };
    const setColor = (vals) => {
      const n = vals.map(Number).filter((v) => !Number.isNaN(v));
      if (n.length === 1) gs.fill = [n[0], n[0], n[0]];
      else if (n.length === 3) gs.fill = n;
      else if (n.length === 4) gs.fill = [1 - Math.min(1, n[0] + n[3]), 1 - Math.min(1, n[1] + n[3]), 1 - Math.min(1, n[2] + n[3])];
    };
    const show = (glyphs, fontRef) => {
      if (!glyphs.length || !ts.font) return;
      const trm = mul([ts.size * ts.th, 0, 0, ts.size, 0, 0], mul(ts.tm, gs.ctm));
      const [x, y] = apply(trm, 0, 0);
      let adv = 0;
      let text = '';
      for (const g of glyphs) {
        text += g.ch;
        adv += (g.w * ts.size + ts.tc + (g.code === 32 && !ts.font.twoByte ? ts.tw : 0)) * ts.th;
      }
      const [x2, y2] = apply(mul(ts.tm, gs.ctm), adv, 0);
      const size = Math.hypot(trm[2], trm[3]);
      this.out.texts.push({
        x, y, x2, y2, w: Math.hypot(x2 - x, y2 - y), size, text, font: fontRef.name, color: [...gs.fill],
      });
      ts.tm = mul([1, 0, 0, 1, adv, 0], ts.tm);
    };

    for (;;) {
      const v = lex.value();
      if (v === undefined) break;
      if (!(v instanceof Op)) { ops.push(v); continue; }
      const a = ops;
      ops = [];
      switch (v.op) {
        case 'q': stack.push({ ...gs, fill: [...gs.fill] }); break;
        case 'Q': if (stack.length) gs = stack.pop(); break;
        case 'cm': if (a.length >= 6) gs.ctm = mul(a.slice(-6), gs.ctm); break;
        case 'g': case 'rg': case 'k': case 'sc': case 'scn': setColor(a); break;
        case 'cs': gs.fill = [0, 0, 0]; break;
        case 'm': case 'l': addPt(a[0], a[1]); break;
        case 'c': addPt(a[0], a[1]); addPt(a[2], a[3]); addPt(a[4], a[5]); break;
        case 'v': case 'y': addPt(a[0], a[1]); addPt(a[2], a[3]); break;
        case 're': addPt(a[0], a[1]); addPt(a[0] + a[2], a[1] + a[3]); break;
        case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*':
          if (path) {
            this.out.fills.push({ x: path.x0, y: path.y0, w: path.x1 - path.x0, h: path.y1 - path.y0, color: [...gs.fill] });
          }
          path = null;
          break;
        case 'n': case 'S': case 's': path = null; break;
        case 'BT': ts.tm = [1, 0, 0, 1, 0, 0]; ts.tlm = [1, 0, 0, 1, 0, 0]; break;
        case 'Tf': {
          const fname = a[0]?.name;
          ts.font = fname ? await this.font(resources, fname) : null;
          ts.size = a[1] ?? 0;
          break;
        }
        case 'Tc': ts.tc = a[0]; break;
        case 'Tw': ts.tw = a[0]; break;
        case 'Tz': ts.th = (a[0] ?? 100) / 100; break;
        case 'TL': ts.tl = a[0]; break;
        case 'Tm': ts.tm = a.slice(-6); ts.tlm = [...ts.tm]; break;
        case 'Td': ts.tlm = mul([1, 0, 0, 1, a[0], a[1]], ts.tlm); ts.tm = [...ts.tlm]; break;
        case 'TD': ts.tl = -a[1]; ts.tlm = mul([1, 0, 0, 1, a[0], a[1]], ts.tlm); ts.tm = [...ts.tlm]; break;
        case 'T*': ts.tlm = mul([1, 0, 0, 1, 0, -ts.tl], ts.tlm); ts.tm = [...ts.tlm]; break;
        case 'Tj': if (a[0] instanceof PdfStr && ts.font) show(decodeText(ts.font, a[0].bin), ts.font); break;
        case "'": case '"':
          ts.tlm = mul([1, 0, 0, 1, 0, -ts.tl], ts.tlm); ts.tm = [...ts.tlm];
          if (v.op === '"') { ts.tw = a[0]; ts.tc = a[1]; }
          if (a.at(-1) instanceof PdfStr && ts.font) show(decodeText(ts.font, a.at(-1).bin), ts.font);
          break;
        case 'TJ':
          for (const part of a[0] ?? []) {
            if (part instanceof PdfStr && ts.font) show(decodeText(ts.font, part.bin), ts.font);
            else if (typeof part === 'number') ts.tm = mul([1, 0, 0, 1, (-part / 1000) * ts.size * ts.th, 0], ts.tm);
          }
          break;
        case 'BI': { // Inline-Bild überspringen
          const end = src.indexOf('EI', lex.pos);
          lex.pos = end < 0 ? src.length : end + 2;
          break;
        }
        case 'Do': {
          const name = a[0]?.name;
          const ref = doc.get(resources.XObject)?.[name];
          const xo = doc.get(ref);
          if (!(xo instanceof Stream)) break;
          const sub = doc.get(xo.dict.Subtype)?.name;
          if (sub === 'Image') {
            const c = [apply(gs.ctm, 0, 0), apply(gs.ctm, 1, 0), apply(gs.ctm, 0, 1), apply(gs.ctm, 1, 1)];
            const xs = c.map((p) => p[0]);
            const ys = c.map((p) => p[1]);
            this.out.images.push({
              ref, name,
              x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
              pixelWidth: doc.get(xo.dict.Width), pixelHeight: doc.get(xo.dict.Height),
            });
          } else if (sub === 'Form' && depth < 8) {
            const m = (doc.get(xo.dict.Matrix) ?? [1, 0, 0, 1, 0, 0]).map((n) => doc.get(n));
            const inner = latin1(await doc.decode(xo));
            await this.run(inner, doc.get(xo.dict.Resources) ?? resources, mul(m, gs.ctm), depth + 1);
          }
          break;
        }
        default: break;
      }
    }
  }
}

/** PDF-Bytes öffnen. */
export async function openPdf(bytes) {
  return new PdfDocument(bytes).init();
}
