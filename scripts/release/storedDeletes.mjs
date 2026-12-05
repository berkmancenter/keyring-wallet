// Which added lines delete stored records, by what each call resolves to (the TypeScript checker), not by names.
//
// A SINK is a storage delete, known by where it is declared (`SINKS`): Credo's record and key APIs, AsyncStorage,
// SecureStore, Keychain. A DELETING function is one in our source whose body calls a sink or another deleting function,
// to a fixpoint; a class method also makes deleting each interface or type member it satisfies (by assignability, or
// by name within its own module), and an object literal's function property the port member it fills. A line is
// flagged when it calls a sink, or a deleting function whose own name says delete (`DELETE_SHAPED`): saving or listing
// through a helper that also repairs duplicates is not a delete. A call the checker cannot resolve (an `any` receiver)
// counts by its name alone when that name is deleteById or deleteAll, and says so.
//
// Exemptions:
// - per line, as tier.mjs's content flags: `// tier-exempt(deletes stored records): <reason>`;
// - per store method, on its DEFINITION: `// tier-transient: <reason>` on a method whose records can be rebuilt (never
//   the only record of a person's decision). Every call it covers is still listed, as "exempt via <Store.method>".
//
// Shadow mode (2026-12-05): tier.mjs prints these findings beside its own verdict and does not change it.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FLAG = 'deletes stored records';

/** Storage deletes, by declaration site: the file, the declaring type's name (when it has one), the member's name. */
export const SINKS = [
  { file: /node_modules\/@credo-ts\//, owner: /(Repository|GenericRecords\w*|StorageService|Storage)$/, name: /^(delete|deleteById|deleteAll)$/ },
  { file: /node_modules\/@credo-ts\//, name: /^(deleteById|deleteAll)$/ },
  { file: /node_modules\/@credo-ts\//, owner: /(KeyManagement\w*|Kms\w*)$/, name: /^deleteKey$/ },
  { file: /async-storage/, name: /^(removeItem|multiRemove|clear)$/ },
  { file: /expo-secure-store/, name: /^deleteItemAsync$/ },
  { file: /react-native-keychain/, name: /^reset\w*$/ },
];

/** The names that say a function deletes: a deleting function is flagged at its call only with one of these. */
export const DELETE_SHAPED = /^(delete|remove|forget|clear|wipe|drop|purge|erase|reset|evict|prune|sweep)/i;
/** Called on an `any`, these names are a storage delete whatever the receiver. */
const UNRESOLVED_DELETE = /^(deleteById|deleteAll)$/;
const EXEMPT = /\/\/\s*tier-exempt\(([^)]+)\):\s*(\S.{9,})$/;
const TRANSIENT = /\/\/\s*tier-transient:\s*(\S.{9,})$/m;

/** The `+` lines of a range, per file, with their line numbers at the tip. */
export function addedLineNumbers(range, { repo }) {
  const [a, b] = range.split('..');
  const diff = execFileSync('git', ['-C', repo, 'diff', '--no-renames', '-U0', `${a}..${b}`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const out = {};
  let file = null;
  let at = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.startsWith('+++ b/') ? l.slice(6) : null; continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) { at = Number(hunk[1]); continue; }
    if (file && l.startsWith('+')) { (out[file] ||= []).push({ line: at, text: l.slice(1) }); at += 1; }
  }
  return out;
}

/**
 * The type pass over one TypeScript project. `project`: its tsconfig, relative to `root`; `include`: which of its files
 * are ours (the source, not tests); `added`: { file: [{ line, text }] } (paths relative to `root`); `sinks`: as SINKS.
 * Answers { available: true, findings } or { available: false, reason }.
 */
export function typePass({ root, project, include, added, sinks = SINKS, typescript }) {
  let ts = typescript;
  if (!ts) {
    try {
      ts = createRequire(path.join(root, 'package.json'))('typescript');
    } catch {
      return { available: false, reason: 'typescript is not installed here (no node_modules)' };
    }
  }
  const cfgPath = path.join(root, project);
  if (!existsSync(cfgPath)) return { available: false, reason: `no ${project}` };
  const dir = path.dirname(cfgPath);
  const read = ts.readConfigFile(cfgPath, ts.sys.readFile);
  if (read.error) return { available: false, reason: `${project}: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}` };
  const cfg = ts.parseJsonConfigFileContent(read.config, ts.sys, dir);
  const ours = (f) => include(path.relative(root, f));
  const program = ts.createProgram(cfg.fileNames.filter(ours), { ...cfg.options, noEmit: true });
  const checker = program.getTypeChecker();
  const key = (d) => d && `${d.getSourceFile().fileName}:${d.pos}`;
  const nameOf = (d) => {
    const n = d && (d.name ? d : d.parent && d.parent.name ? d.parent : null);
    return n && n.name && n.name.getText ? n.name.getText() : '';
  };
  const ownerOf = (d) => {
    const n = d && (d.name ? d : d.parent);
    const o = n && n.parent;
    return o && o.name && o.name.getText ? o.name.getText() : '';
  };
  const isSink = (d) => {
    if (!d || !d.getSourceFile) return false;
    const file = d.getSourceFile().fileName;
    const name = nameOf(d);
    const owner = ownerOf(d);
    return sinks.some((s) => s.file.test(file) && s.name.test(name) && (!s.owner || s.owner.test(owner)));
  };
  const declOf = (call) => {
    const sig = checker.getResolvedSignature(call);
    if (sig && sig.declaration) return sig.declaration;
    const sym = checker.getSymbolAtLocation(call.expression);
    return sym && sym.declarations && sym.declarations[0];
  };
  const calledName = (call) =>
    ts.isPropertyAccessExpression(call.expression) ? call.expression.name.getText() : ts.isIdentifier(call.expression) ? call.expression.getText() : '';
  const unresolvedDelete = (call) => !declOf(call) && UNRESOLVED_DELETE.test(calledName(call));

  // Every function in our source with the calls in its body; members and class methods by name, for the carries below.
  const fns = [];
  const members = new Map();
  const classMethods = new Map();
  const push = (m, k, n) => { if (!m.has(k)) m.set(k, []); m.get(k).push(n); };
  for (const sf of program.getSourceFiles()) {
    if (!ours(sf.fileName)) continue;
    const visit = (n) => {
      if (ts.isFunctionLike(n) && n.body) {
        const calls = [];
        const walk = (m) => { if (ts.isCallExpression(m)) calls.push(m); ts.forEachChild(m, walk); };
        ts.forEachChild(n.body, walk);
        fns.push({ node: n, calls });
      }
      if ((ts.isMethodSignature(n) || ts.isPropertySignature(n)) && n.name) push(members, n.name.getText(), n);
      if ((ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n)) && n.name && n.parent && ts.isClassLike(n.parent)) push(classMethods, n.name.getText(), n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  /** A store method's own `// tier-transient: <reason>`: in the comments just above its definition. */
  const transientOf = (d) => {
    const n = d && (ts.isMethodDeclaration(d) || ts.isPropertyDeclaration(d) ? d : ts.isMethodDeclaration(d.parent) || ts.isPropertyDeclaration(d.parent) ? d.parent : null);
    if (!n) return null;
    const text = n.getSourceFile().text;
    const ranges = ts.getLeadingCommentRanges(text, n.getFullStart()) || [];
    for (const r of ranges) { const m = TRANSIENT.exec(text.slice(r.pos, r.end)); if (m) return m[1].trim(); }
    return null;
  };

  /** What a function node stands for: itself, the port member an object literal fills with it, its holder. */
  const standsFor = (n) => {
    const out = [n];
    const p = n.parent;
    const prop = p && ts.isPropertyAssignment(p) ? p : ts.isMethodDeclaration(n) ? n : null;
    if (prop && prop.parent && ts.isObjectLiteralExpression(prop.parent)) {
      const ctx = checker.getContextualType(prop.parent);
      const sym = ctx && prop.name && ctx.getProperty(prop.name.getText());
      for (const d of (sym && sym.declarations) || []) out.push(d);
    }
    if (p && (ts.isVariableDeclaration(p) || ts.isPropertyDeclaration(p))) out.push(p);
    return out;
  };

  // Two closures: every deleting declaration, and those that delete other than through a tier-transient store method.
  const closure = (skipTransient) => {
    const set = new Set();
    const deleting = (d) => d && (isSink(d) || set.has(key(d)));
    for (let changed = true; changed; ) {
      changed = false;
      for (const { node, calls } of fns) {
        if (set.has(key(node))) continue;
        if (skipTransient && transientOf(node)) continue;
        if (calls.some((c) => deleting(declOf(c)) || unresolvedDelete(c))) {
          for (const d of standsFor(node)) if (!set.has(key(d))) { set.add(key(d)); changed = true; }
        }
      }
      for (const [name, sigs] of members) {
        const impls = (classMethods.get(name) || []).filter((m) => set.has(key(m)) || (m.initializer && set.has(key(m.initializer))));
        if (!impls.length) continue;
        for (const sig of sigs) {
          if (set.has(key(sig))) continue;
          const owner = checker.getTypeAtLocation(sig.parent);
          const sameModule = impls.some((m) => m.getSourceFile() === sig.getSourceFile());
          if (sameModule || impls.some((m) => checker.isTypeAssignableTo(checker.getTypeAtLocation(m.parent), owner))) { set.add(key(sig)); changed = true; }
        }
      }
    }
    return { set, deleting };
  };
  const all = closure(false);
  const strict = closure(true);

  // The added lines' calls.
  const findings = [];
  for (const [file, lines] of Object.entries(added || {})) {
    if (!include(file)) continue;
    const sf = program.getSourceFile(path.join(root, file));
    if (!sf) continue;
    const at = new Map(lines.map((l) => [l.line, l.text]));
    const seen = new Set();
    const walk = (n) => {
      if (ts.isCallExpression(n)) {
        const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
        if (at.has(line) && !seen.has(`${line}:${n.getStart()}`)) {
          seen.add(`${line}:${n.getStart()}`);
          const d = declOf(n);
          const unresolved = unresolvedDelete(n);
          const sink = !unresolved && isSink(d);
          const named = (dd) => [ownerOf(dd), nameOf(dd) || calledName(n)].filter(Boolean).join('.');
          const via = unresolved ? `unresolved ${calledName(n)}` : d ? named(d) : '';
          if (unresolved || sink || (all.deleting(d) && DELETE_SHAPED.test(nameOf(d) || calledName(n)))) {
            const text = at.get(line);
            const em = EXEMPT.exec(text);
            const exempt = em && em[1].trim() === FLAG ? em[2].trim() : null;
            const transient = !sink && !unresolved && !strict.deleting(d) ? transientOf(d) || 'through a tier-transient store method' : null;
            findings.push({ file, line, text: text.trim(), via, ...(exempt ? { exempt } : {}), ...(transient ? { transient: `exempt via ${via}: ${transient}` } : {}) });
          }
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(sf);
  }
  return { available: true, findings };
}

/** Whether `repo`'s working tree is `tip`, so its files are the ones the range ends with. */
export function treeIsTip(repo, tip) {
  try {
    const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const want = execFileSync('git', ['-C', repo, 'rev-parse', `${tip}^{commit}`], { encoding: 'utf8' }).trim();
    if (head !== want) return `the working tree is ${head.slice(0, 9)}, not the range's tip ${want.slice(0, 9)}`;
    const dirty = execFileSync('git', ['-C', repo, 'status', '--porcelain', '--', 'packages/core/src', 'app/src'], { encoding: 'utf8' }).trim();
    return dirty ? 'the working tree has uncommitted changes under packages/core/src or app/src' : null;
  } catch (e) {
    return `could not read the working tree (${String(e.message).split('\n')[0]})`;
  }
}

/** Core's source only, for the shadow's first step (app/src follows at the switch). */
export const CORE = { project: 'packages/core/tsconfig.json', include: (f) => /^packages\/core\/src\//.test(f) && !/__tests__|\.test\.|\.d\.ts$/.test(f) };

/** The shadow: the type pass's findings for a range, never changing tier.mjs's verdict. */
export function shadow(range, { repo }) {
  const started = Date.now();
  const tip = range.split('..')[1];
  const notTip = treeIsTip(repo, tip);
  if (notTip) return { available: false, reason: notTip };
  const added = addedLineNumbers(range, { repo });
  if (!Object.keys(added).some(CORE.include)) return { available: true, findings: [], ms: Date.now() - started, note: 'no added lines in core source' };
  const r = typePass({ root: repo, ...CORE, added });
  return { ...r, ms: Date.now() - started };
}

/** Whether the shadow's findings would hold a change back: any flagged line with no exemption. */
export const wouldHold = (r) => !!(r && r.available && r.findings.some((f) => !f.exempt && !f.transient));

/**
 * As a command, `node storedDeletes.mjs --range <a>..<b>`: the shadow as JSON on stdout. tier.mjs runs it as a child
 * process (a heap cap and a timeout), so running out of memory or time ends the child and leaves tier.mjs's verdict
 * standing: in-process, a V8 out-of-memory error cannot be caught.
 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--range');
  const range = i > 0 ? process.argv[i + 1] : undefined;
  if (!range) {
    process.stderr.write('usage: storedDeletes.mjs --range <a>..<b>\n');
    process.exitCode = 64;
  } else {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const r = shadow(range, { repo });
    process.stdout.write(JSON.stringify({ ...r, wouldHold: wouldHold(r) }));
  }
}
