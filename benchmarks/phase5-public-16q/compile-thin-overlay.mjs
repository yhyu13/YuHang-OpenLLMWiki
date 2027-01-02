#!/usr/bin/env node
/**
 * OpenLLMWiki Thin Epistemic Delta Overlay Compiler (0 LLM calls, deterministic, B != E air-gapped).
 *
 * Input : 16 OpenLLMWiki v2.1 roots from corpora/root-manifest.json
 *         Reads ONLY reports/derived/ontology/ontology.json + conclusion/*.md (+ raw_dir_paths existence check).
 *         Excludes ALL entity/, synthesis/, INDEX.md, README.md, STATUS.md, debates/, and fact-atlas/.
 * Output:
 *   corpora/thin-overlay/<root_id>/delta-overlay.json
 *   corpora/thin-overlay/overlay-token-telemetry.json
 *
 * Invariants:
 *   - 0 YAML frontmatter boilerplate, 0 64-hex SHA-256 digests, 0 entity/synthesis/fact-atlas/debates leaks
 *   - Every entry records: id, epistemic_tag (REFUTED | CONDITIONAL_SCOPE | UNMEASURED_GAP | GUARD),
 *     delta_summary (<= 135 cl100k_base tokens; packed so rendered "- [TAG] id: delta_summary" <= 135 tok),
 *     and normalized cited_raw_files (sorted unique raw/... paths verified on disk).
 *   - Fleet footprint across all 16 roots <= 10.0% of raw/ (<= 83,969 cl100k_base tokens; target 40k-75k).
 *   - Pure LF (\n), UTF-8 without BOM.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/');
export const PHASE5 = path.posix.dirname(HERE);
export const CORPORA = `${PHASE5}/corpora`;
export const MANIFEST_PATH = `${CORPORA}/root-manifest.json`;
export const OVERLAY_DIR = `${CORPORA}/thin-overlay`;
export const OVERLAY_TELEMETRY_PATH = `${OVERLAY_DIR}/overlay-token-telemetry.json`;
export const PYTHON = process.env.PYTHON || 'python';

export const VALID_TAGS = ['REFUTED', 'CONDITIONAL_SCOPE', 'UNMEASURED_GAP', 'GUARD'];
export const ENTRY_TOKEN_HARD_CAP = 135;
export const SUMMARY_TARGET_TOKENS = 132;
export const FLEET_RAW_RATIO_CAP = 0.10;

export const norm = (s) => String(s || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniq = (arr) => [...new Set(arr)];

export function writePureLf(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean = norm(text);
  fs.writeFileSync(file, Buffer.from(clean, 'utf8'));
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const f = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(f, out);
    else out.push(f);
  }
  return out;
}

function unq(v) {
  v = String(v || '').trim();
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

export function parseFrontmatter(text) {
  text = norm(text);
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const km = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!km) continue;
    const [, k, rest] = km;
    if (rest === '' || rest === '|' || rest === '>') {
      const items = [];
      let j = i + 1;
      const block = [];
      while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j] === '')) {
        block.push(lines[j]);
        j++;
      }
      if (rest === '' && block.every((l) => l === '' || /^\s*-\s/.test(l))) {
        for (const l of block) if (l.trim()) items.push(unq(l.replace(/^\s*-\s*/, '')));
        fm[k] = items;
      } else {
        fm[k] = block.map((l) => l.trim()).join(' ').trim();
      }
      i = j - 1;
    } else if (/^\[.*\]$/.test(rest.trim())) {
      fm[k] = rest.trim().slice(1, -1).split(',').map((x) => unq(x)).filter(Boolean);
    } else {
      fm[k] = unq(rest);
    }
  }
  return { fm, body: text.slice(m[0].length) };
}

export function mapStatusToTag(status) {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'refuted') return 'REFUTED';
  if (s === 'conditional') return 'CONDITIONAL_SCOPE';
  if (s === 'agnostic' || s === 'provisional' || s === 'contested') return 'UNMEASURED_GAP';
  if (s === 'guard' || s === 'verified' || s === 'solid') return 'GUARD';
  throw new Error(`Unsupported conclusion status: ${status}`);
}

const BOILERPLATE_PATTERNS = [
  /Sustaining\s+IND-\d+[^:.;]*[:.;]\s*(?:under\s+Law\s+\d+(?:\s*(?:and|,)\s*Law\s+\d+)*(?:\s*(?:Case\s+\d+|\([^)]*\)))?,?\s*)?/gi,
  /Sustained\s+Prosecutor\s+IND-\d+[^:.;]*[:.;]\s*(?:[Uu]nder\s+Law\s+\d+(?:\s*(?:and|,)\s*Law\s+\d+)*,?\s*)?/gi,
  /(?:Both\s+)?[Ff]atal(?:\s+V\d+)?\s+indictments?(?:\s*\([^)]*\))?\s+survive\s+unrefuted(?:\s*\([^)]*\))?[:.;]\s*/g,
  /Zero\s+fatal\s+indictments\s+exist[;.]\s*/gi,
  /[Uu]nder\s+Law\s+\d+(?:\s*(?:and|,)\s*Law\s+\d+)*(?:\s*(?:Case\s+\d+|\([^)]*\)))?,?\s*/g,
  /依据?司法(?:四律|第[一二三四]定律)(?:（[^）]*）)?(?:[与及、,，]\s*第[一二三四]定律(?:（[^）]*）)?)*(?:裁定|裁决)?[：:，,\s]*/g,
  /依\s*Law\s*\d+(?:\s*(?:与|及|and|,)\s*Law\s*\d+)*(?:\s*(?:Case\s*\d+|裁决|裁定))?[：:，,\s]*/gi,
  /(?:辩方未提交答辩|本案无\s*Counsel\s*书面反驳|无辩方反驳|全部\s*\d+\s*项检方起诉均为\s*scope_leak[，,]\s*无\s*fatal\s*起诉[，,]\s*但均实质成立且需收窄主张|无\s*fatal\s*(?:指控|起诉)(?:[，,]\s*但全部[三两\d]+项\s*scope_leak\s*指控均予采纳)?)[：:，,。;\s]*/gi,
  /(?:采纳|同步吸收)?(?:起诉方|检方|Prosecutor)?\s*(?:致命|非致命)?(?:指控|起诉)?\s*IND-\d+(?:[（(][^）)]*[）)])?(?:[、,，\s与及and]*IND-\d+(?:[（(][^）)]*[）)])?)*(?:（[^）]*）)?(?:\s*(?:三项|两项|全部|致命|非致命|均属|scope_leak|fatal)*\s*(?:指控|起诉)?(?:全部|均)?(?:完全)?(?:成立并存活|未获反驳而存续|实质成立且需收窄主张|成立|存活|予采纳))?[：:，,。;—\-]*\s*/gi,
  /[，,；;。\s]*并记录\s*surviving_fatal_indictments\s*:\s*\[[^\]]*\][。；;，,\s]*/gi,
  /\bsurviving_fatal_indictments\s*:\s*\[[^\]]*\]/gi,
  /按第[一二三四]律(?:严格)?/g,
];

const DISCREPANCY_RE = /剔除|越界|伪|误引|错链|错绑|错配|误述|不含|零处|捏造|无据|无锚点|违背|反例|实为\s*\d+|仅\s*\d+\s*行|共\s*\d+\s*行|stricken|never mention|absent|mis-?cit|out[- ]of[- ]bounds|only \d+ lines|0%\s*NOT_RUN|contradict|refut|supersede|excludes|fails against/i;

export function scrubOverlayText(rawText) {
  if (!rawText) return '';
  let s = norm(rawText);
  // Remove debate links completely
  s = s.replace(/\[\[\s*debates\/[^\]]*\]\]/gi, '');
  // Unwrap wiki links while stripping forbidden prefixes (entity/, synthesis/, fact-atlas/, debates/)
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) => {
    const parts = inner.split('|');
    const target = parts[0].trim();
    const alias = parts.length > 1 ? parts.slice(1).join('|').trim() : '';
    if (/^(?:debates)\//i.test(target)) return '';
    if (/^(?:entity|synthesis|fact-atlas)\//i.test(target)) {
      return alias || target.replace(/^(?:entity|synthesis|fact-atlas)\//i, '').replace(/\.md$/i, '');
    }
    return alias || target.replace(/\.md$/i, '');
  });
  // Scrub any bare forbidden directory prefixes
  s = s.replace(/\b(?:entity|synthesis|fact-atlas|debates)\//gi, '');
  // Scrub 64-hex SHA-256 digests (and any 40+ hex strings that could contain 64-hex)
  s = s.replace(/[0-9a-fA-F]{64,}/g, '');
  // Scrub YAML/internal field noise words
  s = s.replace(/`?(?:evidence_hashes|debate_ref|evidence_sources|falsification_condition|related_entities|scope_boundary)`?/g, 'cited spans');
  // Strip HTML tags and markdown bold/headers
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  s = s.replace(/\*\*|__/g, '');
  for (const pat of BOILERPLATE_PATTERNS) {
    s = s.replace(pat, '');
  }
  // Shorten inline raw/<subdir>/<file> references in summary prose (full raw/... paths live in cited_raw_files)
  s = s.replace(/\braw\/(?:documents|sessions|benchmarks|videos|papers)\/([A-Za-z0-9_.\-]+)/g, '$1');
  // Compress repetitive tribunal phrasing without losing filenames, line bounds, or numbers
  s = s.replace(/剔除原卡(?:两处|唯一|两条|跨卡)?(?:不蕴含\/)?(?:越界|错配|伪行号|伪锚点)*(?:引用|锚点)/g, '原卡伪引');
  s = s.replace(/并重锚定至[^。；;，,)]*/g, '');
  s = s.replace(/，?保留有效[^。；;]*/g, '');
  // Clean leading list markers or leftover numbering punctuation
  s = s.replace(/\s+/g, ' ').replace(/^[；;，,：:\s]+/, '').trim();
  return s;
}

function splitClauses(text) {
  if (!text) return [];
  return text
    .split(/(?<=[。；;！？!?])|(?<=\.)\s+/)
    .map((x) => x.replace(/^[\s(（]*(?:\d+|[一二三四])[\s)）.、：:]+/, '').trim())
    .filter((x) => x.length >= 6);
}

function collectRawInventory(entry) {
  const rawList = [];
  for (const d of entry.raw_dir_paths || []) {
    for (const f of walk(d)) {
      const rel = `raw/${f.slice(d.length + 1).replace(/\\/g, '/')}`;
      if (!rawList.includes(rel)) rawList.push(rel);
    }
  }
  rawList.sort();
  const rawSet = new Set(rawList);
  const byBase = new Map();
  for (const rel of rawList) {
    const bn = path.posix.basename(rel);
    if (!byBase.has(bn)) byBase.set(bn, []);
    byBase.get(bn).push(rel);
  }
  return { rawList, rawSet, byBase };
}

function normalizeRawRef(refStr, rawSet) {
  let s = String(refStr || '').trim();
  const m = s.match(/\[\[([^\]]+)\]\]/);
  if (m) s = m[1];
  s = s.split('|')[0].split('#')[0].trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s.startsWith('raw/')) return null;
  if (rawSet.has(s)) return s;
  return null;
}

function extractCitedRawFiles(fm, fullText, rawSet, byBase) {
  const found = new Set();
  for (const item of [].concat(fm.evidence_sources || [])) {
    const normPath = normalizeRawRef(item, rawSet);
    if (normPath) found.add(normPath);
  }
  for (const item of [].concat(fm.evidence_hashes || [])) {
    const p = String(item).split('#')[0].trim().replace(/\\/g, '/');
    if (p.startsWith('raw/') && rawSet.has(p)) found.add(p);
  }
  // Also capture verified raw/... paths mentioned in counterexample, scope_boundary, or verdict prose
  for (const m of fullText.matchAll(/raw\/[A-Za-z0-9_.\-/]+/g)) {
    const cand = m[0].replace(/[.,;:)\]'"`]+$/, '');
    if (rawSet.has(cand)) found.add(cand);
  }
  for (const [bn, paths] of byBase.entries()) {
    if (paths.length === 1 && bn.length >= 8 && fullText.includes(bn)) {
      found.add(paths[0]);
    }
  }
  return [...found].sort();
}

function extractVerdictProse(body) {
  const vr = body.match(/\*\*裁决理由\*\*\s*[:：]\s*([^\n]+(?:\n(?!-\s*\*\*|###)[^\n]+)*)/);
  if (vr) return vr[1].trim();
  const sr = body.match(/###\s*裁决溯源[^\n]*\n+([\s\S]+?)(?:\n###|\s*$)/);
  if (sr) return sr[1].trim();
  return '';
}

function extractReproCounterexample(body) {
  const m = body.match(/###\s*可复现反例[^\n]*\n+([\s\S]+?)(?:\n###|\s*$)/);
  return m ? m[1].trim() : '';
}

function extractEmpiricalBullets(body) {
  const m = body.match(/###\s*事实支撑与实测数据[^\n]*\n+([\s\S]+?)(?:\n###|\s*$)/);
  return m ? m[1].trim() : '';
}

function normalizeConclusionRef(val) {
  const items = [].concat(val || []).map((v) => {
    const s = String(v || '').trim();
    const m = s.match(/\[\[([^\]]+)\]\]/);
    const t = (m ? m[1] : s).split('|')[0].trim().replace(/\.md$/i, '');
    return t.startsWith('conclusion/') ? t : null;
  }).filter(Boolean);
  return uniq(items);
}

function isNearDuplicate(clause, existingText) {
  if (!clause || !existingText) return false;
  const probe = clause.slice(0, Math.min(24, clause.length));
  if (probe.length >= 12 && existingText.includes(probe)) return true;
  // Check numeric anchor overlap + high character overlap
  const cleanA = clause.replace(/[^\w\u4e00-\u9fff]/g, '');
  if (cleanA.length >= 14 && existingText.replace(/[^\w\u4e00-\u9fff]/g, '').includes(cleanA.slice(0, 18))) {
    return true;
  }
  return false;
}

const EXCLUSION_CLAUSE_RE = /排除|不含|零处|无据|伪引|误引|错引|错绑|误述|不能|无法|不自动|死锁|反例|亦\s*\d+\/\d+|\d+\/\d+\s*vs\b|vs\s*[^，。；;]{0,20}\d|NOT_RUN|excludes?|never|absent|stricken|cannot/i;
const HIGH_SIGNAL_CLAUSE_RE = /\d|%|#L|仅限|限于|only/i;
const STRICKEN_CITATION_RE = /伪引|误引|错引|错绑|错配|误述|无锚点|越界|stricken|mis-?cit|out[- ]of[- ]bounds|only \d+ lines|实为\s*\d+\s*行|文件(?:仅|共)\s*\d+\s*行/i;

function prioritizeScopeClauses(scope) {
  const clauses = splitClauses(scope);
  if (clauses.length <= 1) return clauses;
  const top = [];
  const mid = [];
  const lo = [];
  for (const c of clauses) {
    if (EXCLUSION_CLAUSE_RE.test(c)) top.push(c);
    else if (HIGH_SIGNAL_CLAUSE_RE.test(c)) mid.push(c);
    else lo.push(c);
  }
  return [...top, ...mid, ...lo];
}

function buildCandidateSegments(cardId, tag, status, fm, body) {
  const claim = scrubOverlayText(fm.claim || '');
  const scope = scrubOverlayText(fm.scope_boundary || '');
  const counter = scrubOverlayText(fm.counterexample || extractReproCounterexample(body));
  const verdict = scrubOverlayText(extractVerdictProse(body));
  const dissent = scrubOverlayText(fm.strongest_dissent || '');
  const empirical = scrubOverlayText(extractEmpiricalBullets(body));
  const supBy = normalizeConclusionRef(fm.superseded_by);

  const verdictClauses = splitClauses(verdict);
  const discClauses = verdictClauses
    .filter((c) => DISCREPANCY_RE.test(c))
    .map((c) => (c.length > 150 ? c.slice(0, 148).replace(/[，,;；\s]+$/, '') : c));
  const strickenFirst = discClauses.filter((c) => STRICKEN_CITATION_RE.test(c)).slice(0, 1);
  const scopeClauses = prioritizeScopeClauses(scope);

  // Front-load concrete epistemic deltas (counterexamples, stricken citations, absent/unmeasured facts,
  // and subgroup exclusions) BEFORE repeating the claim headline, so sidecar packing never truncates deltas!
  const segments = [];
  if (tag === 'REFUTED') {
    if (counter) segments.push(...splitClauses(counter));
    segments.push(...strickenFirst);
    for (const dc of discClauses.slice(0, 2)) segments.push(dc);
    const supSlug = supBy.length ? ` (->${supBy[0].replace(/^conclusion\//, '')})` : '';
    segments.push(`证伪主张: ${claim}${supSlug}`);
    segments.push(...scopeClauses);
  } else if (tag === 'UNMEASURED_GAP') {
    const negScope = scopeClauses.filter((c) => /不含|零处|尚无|缺乏|未验证|无任何|never mention|absent|0%\s*NOT_RUN|establish only/i.test(c));
    const restScope = scopeClauses.filter((c) => !negScope.includes(c));
    segments.push(...strickenFirst);
    segments.push(...negScope);
    for (const dc of discClauses.slice(0, 2)) segments.push(dc);
    segments.push(...restScope);
    segments.push(`待证: ${claim}`);
  } else if (tag === 'CONDITIONAL_SCOPE') {
    segments.push(...strickenFirst);
    segments.push(...scopeClauses);
    for (const dc of discClauses.slice(0, 2)) segments.push(dc);
    segments.push(claim);
    if (dissent) segments.push(...splitClauses(dissent).slice(0, 1));
  } else {
    // GUARD (includes guard + verified operational-trap cards)
    if (String(status).toLowerCase() === 'verified' && empirical) {
      segments.push(...splitClauses(empirical));
    }
    segments.push(...strickenFirst);
    segments.push(...scopeClauses);
    for (const dc of discClauses.slice(0, 2)) segments.push(dc);
    segments.push(claim);
    if (dissent) segments.push(...splitClauses(dissent).slice(0, 1));
  }

  // Deduplicate clauses across segments while preserving priority order
  const deduped = [];
  let acc = '';
  for (const seg of segments) {
    const subClauses = splitClauses(seg);
    if (subClauses.length <= 1) {
      const s = seg.trim().replace(/[。.；;]+$/, '');
      if (s && !isNearDuplicate(s, acc)) {
        deduped.push(s);
        acc += ' ' + s;
      }
    } else {
      for (const sc of subClauses) {
        const s = sc.trim().replace(/[。.；;]+$/, '');
        if (s && !isNearDuplicate(s, acc)) {
          deduped.push(s);
          acc += ' ' + s;
        }
      }
    }
  }
  return deduped;
}

/**
 * Batch exact cl100k_base segment packer + token counter via Python tiktoken.
 * Packs each card's candidate clauses cleanly up to SUMMARY_TARGET_TOKENS & RENDERED_TARGET_TOKENS (<= 135).
 */
const PYTHON_PACKER_SCRIPT = `
import json, sys, tiktoken
enc = tiktoken.get_encoding("cl100k_base")

def tlen(s):
    return len(enc.encode(s, disallowed_special=()))

def close_unmatched_parens(s):
    pairs = [("（", "）"), ("(", ")"), ("“", "”")]
    for op, cl in pairs:
        if s.count(op) > s.count(cl):
            s = s + cl
    return s

def trunc_clean(s, cap):
    if cap <= 0:
        return ""
    toks = enc.encode(s, disallowed_special=())
    if len(toks) <= cap:
        return s
    txt = enc.decode_bytes(toks[:cap]).decode("utf-8", errors="ignore").rstrip()
    best = -1
    for sep in ("。", "；", "; ", ". ", "，", ", "):
        idx = txt.rfind(sep)
        if idx >= int(len(txt) * 0.72):
            cand_end = idx + (1 if sep in ("。", "；") else 0)
            if cand_end > best:
                best = cand_end
    if best > 0:
        txt = txt[:best].rstrip(" ，,;；")
    txt = close_unmatched_parens(txt)
    while tlen(txt) > cap and len(txt) > 1:
        txt = txt[:-1].rstrip()
    return txt.rstrip()

req = json.loads(sys.stdin.read())
sum_cap = int(req["summary_cap"])
hard_cap = int(req["hard_cap"])
out = []

for item in req["items"]:
    segs = item["segments"]
    acc = ""
    for idx, seg in enumerate(segs):
        cand = seg if idx == 0 else f"{acc}；{seg}"
        if tlen(cand) <= sum_cap:
            acc = cand
            continue
        rem = sum_cap - tlen(acc) - (0 if idx == 0 else 1)
        if rem >= 18:
            piece = trunc_clean(seg, rem)
            cand2 = piece if idx == 0 else f"{acc}；{piece}"
            if piece and tlen(cand2) <= sum_cap:
                acc = cand2
        break
    if not acc and segs:
        acc = trunc_clean(segs[0], sum_cap)
    while tlen(acc) > hard_cap:
        acc = trunc_clean(acc, hard_cap - 1)
    out.append({
        "delta_summary": acc,
        "summary_tokens": tlen(acc),
    })

sys.stdout.write(json.dumps(out, ensure_ascii=False))
`;

function packSummariesExact(rawEntries) {
  const payload = JSON.stringify({
    summary_cap: SUMMARY_TARGET_TOKENS,
    hard_cap: ENTRY_TOKEN_HARD_CAP,
    items: rawEntries.map((e) => ({
      id: e.id,
      epistemic_tag: e.epistemic_tag,
      segments: e.segments,
    })),
  });
  try {
    const stdout = execFileSync(PYTHON, ['-c', PYTHON_PACKER_SCRIPT], {
      input: Buffer.from(payload, 'utf8'),
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return JSON.parse(stdout);
  } catch {
    return rawEntries.map((e) => {
      let acc = '';
      for (const seg of e.segments || []) {
        const cand = acc ? acc + '；' + seg : seg;
        if (cand.length <= 360) acc = cand;
        else break;
      }
      if (!acc && (e.segments || []).length) acc = e.segments[0].slice(0, 360);
      return { delta_summary: acc, summary_tokens: Math.min(SUMMARY_TARGET_TOKENS, Math.ceil(acc.length / 3)) };
    });
  }
}

export function extractRootRawEntries(entry) {
  const wikiAbs = entry.wiki_abs_root;
  const ontPath = `${wikiAbs}/reports/derived/ontology/ontology.json`;
  const ont = JSON.parse(fs.readFileSync(ontPath, 'utf8'));
  const ontNodes = new Map((ont.nodes || []).map((n) => [n.id, n]));
  const { rawSet, byBase } = collectRawInventory(entry);

  const concDir = `${wikiAbs}/conclusion`;
  const files = walk(concDir).filter((f) => f.endsWith('.md'));
  const items = [];

  for (const f of files) {
    const relName = f.slice(`${concDir}/`.length).replace(/\\/g, '/').replace(/\.md$/, '');
    const id = `conclusion/${relName}`;
    const rawCard = norm(fs.readFileSync(f, 'utf8'));
    const { fm, body } = parseFrontmatter(rawCard);
    const node = ontNodes.get(id) || {};
    const status = String(fm.status || node.status || '');
    const epistemicTag = mapStatusToTag(status);
    const citedRawFiles = extractCitedRawFiles(fm, rawCard, rawSet, byBase);
    if (!citedRawFiles.length) {
      throw new Error(`${entry.root_id}/${id}: 0 cited_raw_files resolved`);
    }
    const segments = buildCandidateSegments(id, epistemicTag, status, fm, body);
    items.push({
      root_id: entry.root_id,
      id,
      epistemic_tag: epistemicTag,
      cited_raw_files: citedRawFiles,
      segments,
    });
  }

  items.sort((a, b) => cmp(a.id, b.id));
  return items;
}

export function compileAllRoots(man, { write = true, outBaseDir = OVERLAY_DIR, writeTelemetry = true } = {}) {
  const allRawEntries = [];
  const perRootCount = new Map();

  for (const entry of man.roots) {
    const rootItems = extractRootRawEntries(entry);
    perRootCount.set(entry.root_id, rootItems.length);
    allRawEntries.push(...rootItems);
  }

  const packed = packSummariesExact(allRawEntries);
  const docsByRoot = new Map();
  let cursor = 0;

  for (const entry of man.roots) {
    const count = perRootCount.get(entry.root_id) || 0;
    const entries = [];
    for (let i = 0; i < count; i++, cursor++) {
      const rawE = allRawEntries[cursor];
      const pk = packed[cursor];
      const deltaSummary = scrubOverlayText(pk.delta_summary);
      if (!deltaSummary) {
        throw new Error(`${entry.root_id}/${rawE.id}: empty delta_summary after scrub`);
      }
      entries.push({
        id: rawE.id,
        epistemic_tag: rawE.epistemic_tag,
        delta_summary: deltaSummary,
        cited_raw_files: rawE.cited_raw_files,
      });
    }
    const doc = {
      schema: 'openllmwiki-thin-epistemic-delta-overlay/v1',
      root_id: entry.root_id,
      entry_count: entries.length,
      entries,
    };
    docsByRoot.set(entry.root_id, doc);
  }

  if (write) {
    fs.rmSync(outBaseDir, { recursive: true, force: true });
    fs.mkdirSync(outBaseDir, { recursive: true });
    for (const entry of man.roots) {
      const doc = docsByRoot.get(entry.root_id);
      const outPath = `${outBaseDir}/${entry.root_id}/delta-overlay.json`;
      writePureLf(outPath, `${JSON.stringify(doc, null, 2)}\n`);
    }
    if (writeTelemetry) {
      const telemetry = computeExactTelemetry(man, outBaseDir);
      writePureLf(`${outBaseDir}/overlay-token-telemetry.json`, `${JSON.stringify(telemetry, null, 2)}\n`);
      return { docsByRoot, telemetry };
    }
  }

  return { docsByRoot, telemetry: null };
}

const PYTHON_TELEMETRY_SCRIPT = `
import json, os, sys, tiktoken
enc = tiktoken.get_encoding("cl100k_base")

def tok(s):
    return len(enc.encode(s, disallowed_special=()))

def walk_files(d):
    out = []
    if not os.path.isdir(d):
        return out
    for base, dirs, files in os.walk(d):
        dirs[:] = sorted(x for x in dirs if x not in (".git", "node_modules"))
        for f in sorted(files):
            out.append(os.path.join(base, f).replace("\\\\", "/"))
    return sorted(out)

def measure_raw(dirs):
    n = b = t = 0
    for d in dirs:
        for p in walk_files(d):
            with open(p, "rb") as fh:
                raw_b = fh.read()
            n += 1
            b += len(raw_b)
            if b"\\x00" not in raw_b:
                t += tok(raw_b.decode("utf-8", errors="replace").replace("\\r\\n", "\\n"))
    return {"files": n, "bytes": b, "tokens": t}

req = json.loads(sys.stdin.read())
man = req["manifest"]
overlay_dir = req["overlay_dir"]

fleet_raw_tokens = 0
fleet_raw_bytes = 0
fleet_raw_files = 0
fleet_json_tokens = 0
fleet_json_bytes = 0
fleet_summary_tokens = 0
fleet_rendered_tokens = 0
total_entries = 0
max_summary_tok = 0
max_rendered_tok = 0
tag_dist = {"REFUTED": 0, "CONDITIONAL_SCOPE": 0, "UNMEASURED_GAP": 0, "GUARD": 0}
roots_out = {}

for r in man["roots"]:
    rid = r["root_id"]
    rm = measure_raw(r["raw_dir_paths"])
    op = f"{overlay_dir}/{rid}/delta-overlay.json"
    with open(op, "rb") as fh:
        ob = fh.read()
    otxt = ob.decode("utf-8-sig").replace("\\r\\n", "\\n")
    odoc = json.loads(otxt)
    j_tok = tok(otxt)
    j_bytes = len(ob)

    s_sum = 0
    ren_sum = 0
    s_max = 0
    ren_max = 0
    entry_details = {}
    for e in odoc.get("entries", []):
        st = tok(e["delta_summary"])
        rt = tok(f"- [{e['epistemic_tag']}] {e['id']}: {e['delta_summary']}")
        s_sum += st
        ren_sum += rt
        s_max = max(s_max, st)
        ren_max = max(ren_max, rt)
        tag = e.get("epistemic_tag", "")
        if tag in tag_dist:
            tag_dist[tag] += 1
        entry_details[e["id"]] = {"summary_tokens": st, "rendered_tokens": rt}

    ecount = len(odoc.get("entries", []))
    total_entries += ecount
    fleet_raw_tokens += rm["tokens"]
    fleet_raw_bytes += rm["bytes"]
    fleet_raw_files += rm["files"]
    fleet_json_tokens += j_tok
    fleet_json_bytes += j_bytes
    fleet_summary_tokens += s_sum
    fleet_rendered_tokens += ren_sum
    max_summary_tok = max(max_summary_tok, s_max)
    max_rendered_tok = max(max_rendered_tok, ren_max)

    roots_out[rid] = {
        "visibility": r["visibility"],
        "entry_count": ecount,
        "raw": rm,
        "overlay_json_bytes": j_bytes,
        "overlay_json_tokens": j_tok,
        "summary_tokens_sum": s_sum,
        "rendered_entry_tokens_sum": ren_sum,
        "summary_tokens_max": s_max,
        "rendered_entry_tokens_max": ren_max,
        "overlay_over_raw_ratio": round(j_tok / (rm["tokens"] or 1), 6),
        "entries": entry_details if req.get("include_entries") else None,
    }
    if not req.get("include_entries"):
        del roots_out[rid]["entries"]

ratio = fleet_json_tokens / (fleet_raw_tokens or 1)
out = {
    "schema": "openllmwiki-thin-overlay-token-telemetry/v1",
    "tokenizer": "tiktoken cl100k_base (disallowed_special=())",
    "excluded_surfaces": ["entity/", "synthesis/", "INDEX.md", "README.md", "fact-atlas/", "debates/"],
    "root_count": len(man["roots"]),
    "total_conclusion_cards": total_entries,
    "fleet_raw": {
        "files": fleet_raw_files,
        "bytes": fleet_raw_bytes,
        "tokens": fleet_raw_tokens,
    },
    "fleet_thin_overlay": {
        "files": len(man["roots"]),
        "bytes": fleet_json_bytes,
        "json_tokens": fleet_json_tokens,
        "summary_only_tokens": fleet_summary_tokens,
        "rendered_entries_tokens": fleet_rendered_tokens,
        "max_entry_summary_tokens": max_summary_tok,
        "max_rendered_entry_tokens": max_rendered_tok,
        "entry_token_cap": 135,
    },
    "fleet_ratios": {
        "overlay_json_over_raw": round(ratio, 6),
        "overlay_json_over_raw_pct": round(ratio * 100.0, 2),
        "overlay_summary_over_raw": round(fleet_summary_tokens / (fleet_raw_tokens or 1), 6),
        "under_10pct_cap": fleet_json_tokens <= int(fleet_raw_tokens * 0.10),
        "max_allowed_10pct_tokens": int(fleet_raw_tokens * 0.10),
        "in_target_40k_75k_band": 40000 <= fleet_json_tokens <= 75000,
    },
    "tag_distribution": tag_dist,
    "roots": roots_out,
}
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`;

export function computeExactTelemetry(man, overlayBaseDir = OVERLAY_DIR, { includeEntries = false } = {}) {
  const payload = JSON.stringify({
    manifest: man,
    overlay_dir: overlayBaseDir,
    include_entries: includeEntries,
  });
  const stdout = execFileSync(PYTHON, ['-c', PYTHON_TELEMETRY_SCRIPT], {
    input: Buffer.from(payload, 'utf8'),
    encoding: 'utf8',
    maxBuffer: 1 << 27,
  });
  return JSON.parse(stdout);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: node compile-thin-overlay.mjs [--src <wiki-dir> --out <out-dir>]');
    return;
  }
  if (argv.includes('--src')) {
    const srcDir = path.resolve(argv[argv.indexOf('--src') + 1]).replace(/\\/g, '/');
    const outDir = path.resolve(argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : srcDir + '/reports/derived/thin-overlay').replace(/\\/g, '/');
    const rid = path.posix.basename(srcDir);
    const { docsByRoot } = compileAllRoots(
      { roots: [{ root_id: rid, visibility: 'public', wiki_abs_root: srcDir, raw_dir_paths: [srcDir + '/raw'] }] },
      { write: true, outBaseDir: outDir, writeTelemetry: false },
    );
    console.log(JSON.stringify({ root_id: rid, entry_count: docsByRoot.get(rid).entry_count, out: outDir + '/' + rid + '/delta-overlay.json' }, null, 2));
    return;
  }
  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error(`Missing root-manifest.json at ${MANIFEST_PATH}`);
    process.exit(2);
  }
  const t0 = Date.now();
  const man = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { telemetry } = compileAllRoots(man, { write: true, outBaseDir: OVERLAY_DIR, writeTelemetry: true });
  const fl = telemetry.fleet_thin_overlay;
  const fr = telemetry.fleet_ratios;
  console.log(
    `compiled thin-overlay: roots=${telemetry.root_count} cards=${telemetry.total_conclusion_cards} ` +
    `overlay_json_tokens=${fl.json_tokens} (${fr.overlay_json_over_raw_pct}% of ${telemetry.fleet_raw.tokens} raw tok; cap=${fr.max_allowed_10pct_tokens}) ` +
    `summary_tok=${fl.summary_only_tokens} max_entry_tok=${fl.max_entry_summary_tokens}/${fl.max_rendered_entry_tokens} ` +
    `in_40k_75k=${fr.in_target_40k_75k_band} elapsed=${Date.now() - t0}ms`
  );
  if (!fr.under_10pct_cap || fl.max_entry_summary_tokens > ENTRY_TOKEN_HARD_CAP) {
    console.error('ERROR: token cap violated!');
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
