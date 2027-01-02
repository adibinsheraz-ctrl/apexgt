#!/usr/bin/env node
/*
 * APEX GT — zero-dependency tree shaker for the game's IIFE source files.
 *
 * Each js/*.js file is a self-contained IIFE `(function (global) { ... })(window);`.
 * The tool tokenizes every file, collects the module-scope declarations (function / class /
 * const / let), builds a reference graph between them and removes declarations that are not
 * reachable from any externally referenced binding (dead code). Because removed declarations
 * are dead, output behaviour is identical while low-end devices parse / compile less script.
 *
 * Usage:
 *   node tools/treeshake.mjs                 # report dead code (dry run)
 *   node tools/treeshake.mjs --check         # same as dry run (CI friendly alias)
 *   node tools/treeshake.mjs --write         # prune dead declarations in place
 *   node tools/treeshake.mjs --dir js --json report.json
 *   node tools/treeshake.mjs --fail-on-dead  # exit 1 when dead code is found (CI guard)
 *
 * Zero dependencies, works on Node 16+.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const REGEX_AFTER_KEYWORD = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do',
  'yield', 'await', 'instanceof'
]);
const PUNCS = [
  '>>>=', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '...',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'
];
const SINGLE_PUNCS = '{}()[];,.?:~!%^&*+-/<>|=';

function isIdStart(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$'; }
function isIdPart(c) { return isIdStart(c) || (c >= '0' && c <= '9'); }
function isDigit(c) { return c >= '0' && c <= '9'; }

// ---------------------------------------------------------------------------------------------
// Tokenizer: returns [{ type, value, start, end }] with comments and whitespace removed.
// Handles nested template literal interpolations and regex literals well enough for JS sources.
// ---------------------------------------------------------------------------------------------
export function tokenize(src) {
  const toks = [];
  const n = src.length;
  let i = 0;
  let prev = null;

  const push = (type, value, start, end) => { prev = { type, value, start, end }; toks.push(prev); };
  const regexAllowed = () => {
    if (!prev) return true;
    if (prev.type === 'punc') return !(prev.value === ')' || prev.value === ']' || prev.value === '}' || prev.value === '++' || prev.value === '--');
    if (prev.type === 'id') return REGEX_AFTER_KEYWORD.has(prev.value);
    return false;
  };

  function skipTrivia() {
    for (;;) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\uFEFF') { i++; continue; }
      if (c === '/' && src[i + 1] === '/') { i += 2; while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2; continue;
      }
      break;
    }
  }

  function scanString(quote) {
    const s = i; i++;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === quote) { i++; break; }
      if (c === '\n') break; // unterminated - be forgiving
      i++;
    }
    push('str', src.slice(s, i), s, i);
  }

  function scanRegex() {
    const s = i; i++;
    let inClass = false;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') break;
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { i++; break; }
      i++;
    }
    while (i < n && isIdPart(src[i])) i++;
    push('regex', src.slice(s, i), s, i);
  }

  function scanTemplate() {
    // i is just after the opening backtick
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { i++; return; }
      if (c === '$' && src[i + 1] === '{') {
        push('punc', '${', i, i + 2);
        i += 2;
        scanCode(true);
        // i now points at the matching '}' of the interpolation
        if (src[i] === '}') { push('punc', '}', i, i + 1); i++; }
        continue;
      }
      i++;
    }
  }

  function scanCode(stopOnCloseBrace) {
    let braceDepth = 0;
    while (i < n) {
      skipTrivia();
      if (i >= n) return;
      const c = src[i];
      if (c === '`') { const s = i; i++; scanTemplate(); push('tpl', src.slice(s, i), s, i); continue; }
      if (c === '"' || c === "'") { scanString(c); continue; }
      if (isIdStart(c)) {
        const s = i; i++;
        while (i < n && isIdPart(src[i])) i++;
        push('id', src.slice(s, i), s, i);
        continue;
      }
      if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
        const s = i; i++;
        while (i < n && (isIdPart(src[i]) || src[i] === '.')) i++;
        push('num', src.slice(s, i), s, i);
        continue;
      }
      if (c === '/' && regexAllowed()) { scanRegex(); continue; }
      if (stopOnCloseBrace) {
        if (c === '{') braceDepth++;
        else if (c === '}') {
          if (braceDepth === 0) return; // leave '}' for the template scanner
          braceDepth--;
        }
      }
      // punctuator
      let p = null;
      for (const cand of PUNCS) if (src.startsWith(cand, i)) { p = cand; break; }
      if (!p) p = c;
      if (p.length === 1 && SINGLE_PUNCS.indexOf(p) < 0) { i++; continue; } // unknown char, skip
      const s = i; i += p.length;
      push('punc', p, s, i);
    }
  }

  scanCode(false);
  return toks;
}

// ---------------------------------------------------------------------------------------------
// Module-scope declaration finder (inside the file's top-level IIFE body)
// ---------------------------------------------------------------------------------------------
export function findCandidates(toks) {
  // locate the top-level IIFE body `(function (global) {`
  let fnIdx = -1;
  for (let k = 0; k < Math.min(toks.length - 3, 16); k++) {
    if (toks[k].type === 'id' && toks[k].value === 'function' && toks[k + 1].type === 'punc' && toks[k + 1].value === '(') { fnIdx = k; break; }
  }
  if (fnIdx < 0) return null;
  let bodyOpen = -1;
  for (let k = fnIdx; k < toks.length - 1; k++) {
    if (toks[k].type === 'punc' && toks[k].value === '{') { bodyOpen = k; break; }
    if (toks[k].type === 'punc' && toks[k].value === ';') break;
  }
  if (bodyOpen < 0) return null;

  const N = toks.length;
  // depth before each token relative to the IIFE body interior
  const bd = new Int32Array(N), pd = new Int32Array(N), match = new Int32Array(N).fill(-1);
  const stack = [bodyOpen];
  let b = 0, p = 0;
  for (let k = bodyOpen + 1; k < N; k++) {
    const t = toks[k];
    bd[k] = b; pd[k] = p;
    if (t.type !== 'punc') continue;
    const v = t.value;
    if (v === '{' || v === '(' || v === '[') { stack.push(k); if (v === '{') b++; else p++; }
    else if (v === '}' || v === ')' || v === ']') {
      const open = stack.pop();
      if (open !== undefined) match[open] = k;
      match[k] = open === undefined ? -1 : open;
      if (v === '}') { b--; if (b < 0) { /* end of IIFE body */ bd[k] = 0; break; } }
      else p--;
      // note: bd/pd stored as depth *before* the closing token; after decrement it's the outer depth
    }
  }
  const bodyClose = (() => {
    const openTok = bodyOpen;
    return match[openTok] !== undefined && match[openTok] > 0 ? match[openTok] : -1;
  })();

  const isStmtStart = (k) => {
    if (k <= bodyOpen) return false;
    if (bd[k] !== 0 || pd[k] !== 0) return false;
    const pv = toks[k - 1];
    return k - 1 === bodyOpen || (pv.type === 'punc' && (pv.value === ';' || pv.value === '}'));
  };

  const cands = [];
  for (let k = bodyOpen + 1; k < bodyClose; k++) {
    const t = toks[k];
    if (t.type !== 'id') continue;
    if (bd[k] !== 0 || pd[k] !== 0) continue;
    let start = k;
    // `async function name`
    if (t.value === 'async' && toks[k + 1] && toks[k + 1].value === 'function') continue; // handled at function token? keep simple: skip async
    if (t.value === 'function' || t.value === 'class') {
      if (!isStmtStart(k)) continue;
      let nameTok = toks[k + 1];
      if (!nameTok || nameTok.type !== 'id') continue;
      // find opening brace of body
      let open = -1;
      for (let j = k + 2; j < bodyClose; j++) {
        if (toks[j].type === 'punc' && toks[j].value === '{') { open = j; break; }
        if (toks[j].type === 'punc' && toks[j].value === ';') break;
      }
      if (open < 0 || match[open] < 0) continue;
      cands.push({ kind: t.value, name: nameTok.value, declTok: k, nameTok: k + 1, startTok: k, endTok: match[open], tokStart: toks[k].start, tokEnd: toks[match[open]].end });
      continue;
    }
    if (t.value === 'const' || t.value === 'let') {
      if (!isStmtStart(k)) continue;
      const nameTok = toks[k + 1], eq = toks[k + 2];
      if (!nameTok || nameTok.type !== 'id' || !eq || eq.type !== 'punc' || eq.value !== '=') continue; // skip destructuring / multiple
      // find terminating `;` at depth 0; abort on top-level comma or next statement keyword (ASI)
      let end = -1, bad = false;
      for (let j = k + 3; j < bodyClose; j++) {
        const tj = toks[j];
        if (bd[j] === 0 && pd[j] === 0) {
          if (tj.type === 'punc' && tj.value === ';') { end = j; break; }
          if (tj.type === 'punc' && tj.value === ',') { bad = true; break; }
          if (tj.type === 'id' && (tj.value === 'function' || tj.value === 'class' || tj.value === 'const' || tj.value === 'let' || tj.value === 'var')) { bad = true; break; }
        }
      }
      if (bad || end < 0) continue;
      // safety: declarations whose initializer assigns/mutates (bare `=` token) or uses await/yield are not removed
      let unsafeInit = false;
      for (let j = k + 3; j < end; j++) {
        const tj = toks[j];
        if ((tj.type === 'punc' && tj.value === '=') || (tj.type === 'id' && (tj.value === 'await' || tj.value === 'yield'))) { unsafeInit = true; break; }
      }
      cands.push({ kind: t.value, name: nameTok.value, declTok: k, nameTok: k + 1, startTok: k, endTok: end, tokStart: toks[k].start, tokEnd: toks[end].end, unsafeInit });
    }
  }
  return { bodyOpen, bodyClose, cands };
}

// ---------------------------------------------------------------------------------------------
// Dead-code analysis for one source file
// ---------------------------------------------------------------------------------------------
export function analyzeSource(src) {
  const toks = tokenize(src);
  const found = findCandidates(toks);
  if (!found || !found.cands.length) return { dead: [], cands: [] };
  const { cands } = found;

  // index candidates and group by declared name
  const byName = new Map();
  for (let ci = 0; ci < cands.length; ci++) {
    const c = cands[ci]; c.idx = ci;
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name).push(ci);
  }
  const extRoot = new Uint8Array(cands.length);
  for (let ci = 0; ci < cands.length; ci++) {
    const c = cands[ci];
    if (byName.get(c.name).length > 1 || c.unsafeInit) extRoot[ci] = 1; // duplicates / side-effectful initializers: keep
  }

  // map token index -> owning candidate (if the token lies inside a candidate's span)
  const owner = new Int32Array(toks.length).fill(-1);
  for (let ci = 0; ci < cands.length; ci++) {
    const c = cands[ci];
    for (let k = c.startTok; k <= c.endTok; k++) owner[k] = ci;
  }

  // reference graph: live declaration -> candidate declarations referenced inside its span.
  // Any occurrence outside all candidate spans is an external reference and roots the declaration.
  const adj = cands.map(() => []);
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.type !== 'id') continue;
    const list = byName.get(t.value);
    if (!list) continue;
    const oi = owner[k];
    if (oi === -1) { for (const ci of list) extRoot[ci] = 1; continue; }
    if (k === cands[oi].nameTok) continue;
    for (const ci of list) if (ci !== oi) adj[oi].push(ci);
  }

  // reachability from external roots (dead cycles stay dead)
  const live = new Uint8Array(cands.length);
  const queue = [];
  for (let ci = 0; ci < cands.length; ci++) if (extRoot[ci]) { live[ci] = 1; queue.push(ci); }
  while (queue.length) {
    const ci = queue.pop();
    for (const j of adj[ci]) if (!live[j]) { live[j] = 1; queue.push(j); }
  }

  const dead = [];
  for (let ci = 0; ci < cands.length; ci++) {
    if (live[ci]) continue;
    const c = cands[ci];
    dead.push({ name: c.name, kind: c.kind, start: c.tokStart, end: c.tokEnd, bytes: c.tokEnd - c.tokStart, line: lineOf(src, c.tokStart) });
  }
  return { dead, cands: cands.map((c, ci) => ({ name: c.name, kind: c.kind, live: !!live[ci] })) };
}

function lineOf(src, pos) {
  let line = 1;
  for (let i = 0; i < pos; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

// Remove dead top-level code spans (whole lines when the span occupies its own lines).
export function pruneSource(src, dead) {
  if (!dead.length) return src;
  const edits = [];
  for (const d of dead) {
    let s = d.start, e = d.end;
    // extend start to line start when only whitespace precedes
    let ls = s; while (ls > 0 && (src[ls - 1] === ' ' || src[ls - 1] === '\t')) ls--;
    let le = e; while (le < src.length && (src[le] === ' ' || src[le] === '\t')) le++;
    const ownLines = (ls === 0 || src[ls - 1] === '\n') && (le >= src.length || src[le] === '\r' || src[le] === '\n');
    if (ownLines) {
      s = ls;
      e = le;
      if (src[e] === '\r') e++;
      if (src[e] === '\n') e++;
      // swallow one preceding blank line if present
      if (s >= 2 && src[s - 1] === '\n' && src[s - 2] === '\n') s--;
    }
    edits.push([s, e]);
  }
  edits.sort((a, b) => b[0] - a[0]);
  let out = src;
  let last = Infinity;
  for (const [s, e] of edits) {
    if (e > last) continue; // overlapping span, skip
    out = out.slice(0, s) + out.slice(e);
    last = s;
  }
  return out;
}

export function shakeFile(file, opts = {}) {
  const src = fs.readFileSync(file, 'utf8');
  const res = analyzeSource(src);
  let pruned = 0;
  if (opts.write && res.dead.length) {
    const out = pruneSource(src, res.dead);
    fs.writeFileSync(file, out, 'utf8');
    pruned = src.length - out.length;
  }
  return { file, dead: res.dead, bytes: res.dead.reduce((a, d) => a + d.bytes, 0), pruned };
}

function main() {
  const args = process.argv.slice(2);
  const opts = { write: false, failOnDead: false, json: null, dirs: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--write' || a === '-w') opts.write = true;
    else if (a === '--check' || a === '-c') { /* dry-run alias */ }
    else if (a === '--fail-on-dead') opts.failOnDead = true;
    else if (a === '--json') opts.json = args[++i];
    else if (a === '--dir' || a === '-d') opts.dirs.push(args[++i]);
    else if (a === '--help' || a === '-h') { console.log('Usage: node tools/treeshake.mjs [--check] [--write] [--dir <dir>]... [--json <file>] [--fail-on-dead]'); return; }
    else if (!a.startsWith('-')) opts.dirs.push(a);
  }
  if (!opts.dirs.length) opts.dirs.push('js');
  const files = [];
  for (const d of opts.dirs) {
    if (!fs.existsSync(d)) { console.error('No such directory: ' + d); process.exit(2); }
    for (const f of fs.readdirSync(d).sort()) if (f.endsWith('.js')) files.push(path.join(d, f));
  }
  const report = { files: [], totalDead: 0, totalBytes: 0, totalPruned: 0 };
  for (const f of files) {
    const r = shakeFile(f, opts);
    report.files.push({ file: f, dead: r.dead, bytes: r.bytes, pruned: r.pruned });
    report.totalDead += r.dead.length; report.totalBytes += r.bytes; report.totalPruned += r.pruned;
    if (r.dead.length) {
      console.log(`${f}: ${r.dead.length} dead declaration(s), ${r.bytes} bytes${opts.write ? ` (pruned ${r.pruned} bytes)` : ''}`);
      for (const d of r.dead) console.log(`  line ${d.line}: ${d.kind} ${d.name} (${d.bytes} bytes)`);
    }
  }
  console.log(`\nTree shake ${opts.write ? 'complete' : 'dry-run'}: ${report.totalDead} dead declaration(s), ${report.totalBytes} bytes of dead code across ${files.length} file(s)` + (opts.write ? `; removed ${report.totalPruned} bytes.` : '. Re-run with --write to prune.'));
  if (opts.json) fs.writeFileSync(opts.json, JSON.stringify(report, null, 2));
  if (opts.failOnDead && report.totalDead > 0) process.exit(1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
