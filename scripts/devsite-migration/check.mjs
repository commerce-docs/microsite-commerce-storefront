import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse as csvParse } from 'csv-parse/sync';
import { load } from 'cheerio';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import { digest, inventory, readManifest, sourceRoot, within } from './migrate.mjs';
import { exl, normalize } from './routes.mjs';

const walk = (node) => [node, ...(node.children ?? []).flatMap(walk)];
const parse = (value) => unified().use(remarkParse).use(remarkFrontmatter, ['yaml']).use(remarkGfm).parse(value);
const tokens = (value) => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

export function parity(expected, actual, threshold = 0.995) {
  const counts = (value) => {
    const result = new Map();
    for (const token of tokens(value)) result.set(token, (result.get(token) ?? 0) + 1);
    return result;
  };
  const compare = (first, second) => {
    const missing = [];
    let total = 0;
    for (const [token, count] of first) {
      total += count;
      for (let index = 0; index < count - (second.get(token) ?? 0); index++) missing.push(token);
    }
    return { coverage: total ? 1 - missing.length / total : 0, missing: missing.slice(0, 40) };
  };
  const expectedTokens = counts(expected);
  const actualTokens = counts(actual);
  const source = compare(expectedTokens, actualTokens);
  const target = compare(actualTokens, expectedTokens);
  return { pass: source.coverage >= threshold && target.coverage >= threshold, source, target };
}

export function markdownText(markdown) {
  const tree = parse(markdown);
  for (const node of walk(tree)) if (node.type === 'table' && node.children[0]?.children.map((cell) => walk(cell).filter((child) => child.type === 'text').map((child) => child.value).join('')).join(' ') === 'Token Value') node.children.shift();
  // Escaped `\<br/>` is the devsite table line break, not article text.
  return walk(tree).filter((node) => ['text', 'inlineCode', 'code'].includes(node.type)).map((node) => node.type === 'text' ? node.value.replaceAll('<br/>', ' ') : node.value).join(' ');
}

export function liveText(markup) {
  const document = load(markup);
  const content = document('.sl-markdown-content').first();
  if (!content.length) throw new Error('Live response has no Starlight article body');
  content.find('script, style, template, button, .copy, .gutter, .anchor-link, .sr-only, .visually-hidden, .task-eyebrow, .mermaid-loading, [role="tooltip"], img, svg').remove();
  content.find('tr').each((index, element) => {
    if (document(element).children('th').map((cellIndex, cell) => document(cell).text().trim()).get().join(' ') === 'Token Value') document(element).remove();
  });
  content.find('br').replaceWith(' ');
  content.find('.title, .token-name, .token-value').each((index, element) => document(element).append(' '));
  content.find('p, div, section, pre, li, td, th, tr, h1, h2, h3, h4, h5, h6, blockquote, summary').each((index, element) => document(element).append(' '));
  return document('main h1').first().text() + ' ' + content.text();
}

export async function checkRedirect(entry, request = fetch) {
  const source = await request(entry.from, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
  const location = source.headers.get('location');
  const target = location ? new URL(location, entry.from).href : null;
  if (source.status !== 301 || target !== entry.to) return { pass: false, from: entry.from, status: source.status, location: target, expected: entry.to };
  const response = await request(entry.to, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
  return { pass: response.status >= 200 && response.status < 300, from: entry.from, targetStatus: response.status };
}

export async function check(target, options = {}) {
  const manifest = readManifest(target);
  if (!manifest.pages.length) throw new Error('No migrated pages in manifest');
  const rows = inventory();
  const config = fs.readFileSync(path.join(target, 'src/pages/config.md'), 'utf8');
  const migrated = new Map(manifest.pages.map((page) => [normalize(page.url), page]));
  const reports = [];
  for (const entry of manifest.pages) {
    const errors = [];
    const file = within(path.join(target, 'src/pages'), entry.devsite);
    let result;
    try {
      const source = fs.readFileSync(path.join(sourceRoot, 'src/content/docs', entry.page));
      const output = fs.readFileSync(file, 'utf8');
      if (digest(source) !== entry.sourceHash) errors.push('Source changed since conversion');
      if (digest(output) !== entry.outputHash) errors.push('Output changed since conversion');
      if (!/^[a-f0-9]{40}$/.test(entry.sha)) errors.push('Missing full source sha');
      if (rows.find((row) => row.file === entry.page)?.sha !== entry.sha) errors.push('Manifest sha differs from inventory');
      if (!config.includes(`](${entry.devsite})`)) errors.push('Page is missing from config.md');
      for (const [asset, hash] of Object.entries(entry.assetHashes ?? {})) {
        if (digest(fs.readFileSync(within(path.join(target, 'src/pages'), asset))) !== hash) errors.push(`Asset changed: ${asset}`);
      }
      for (const node of walk(parse(output))) {
        if (node.type === 'link' && !node.url.startsWith('#')) {
          const url = new URL(node.url, `${exl}${entry.url}`);
          if (url.href.startsWith(exl + '/')) {
            const linked = migrated.get(normalize(url.pathname.slice(new URL(exl).pathname.length)));
            if (linked) errors.push(`ExL link still points to migrated page: ${linked.url}`);
          }
        }
        if (node.type === 'image' && !/^https?:/.test(node.url)) {
          const image = within(path.join(target, 'src/pages'), path.posix.join(path.posix.dirname(entry.devsite), node.url));
          if (!fs.existsSync(image)) errors.push(`Missing image: ${node.url}`);
        }
        if (node.type.startsWith('mdxJsx') && /^[A-Z]/.test(node.name ?? '') && !['InlineAlert', 'Tab'].includes(node.name)) errors.push(`Unconverted component: ${node.name}`);
      }
      if (options.live) {
        const response = await fetch(`${exl}${entry.url}`, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`Live ExL HTTP ${response.status}`);
        result = parity(liveText(await response.text()), markdownText(output));
        if (!result.pass) errors.push('Live content parity failed; inspect missing tokens in report');
      }
    } catch (error) { errors.push(error.message); }
    reports.push({ page: entry.page, pass: errors.length === 0, errors, ...(result ? { parity: result } : {}) });
  }
  return { pass: reports.every((entry) => entry.pass), live: Boolean(options.live), pages: reports };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { target: { type: 'string' }, live: { type: 'boolean' }, redirects: { type: 'string' }, output: { type: 'string' } } });
    let result;
    if (values.redirects) {
      const entries = csvParse(fs.readFileSync(values.redirects), { columns: true });
      const reports = [];
      for (const entry of entries) {
        try { reports.push(await checkRedirect(entry)); }
        catch (error) { reports.push({ pass: false, from: entry.from, error: error.message }); }
      }
      result = { pass: reports.every((entry) => entry.pass), redirects: reports };
    } else {
      if (!values.target) throw new Error('--target or --redirects is required');
      result = await check(path.resolve(values.target), values);
    }
    const output = JSON.stringify(result, null, 2) + '\n';
    if (values.output) {
      fs.mkdirSync(path.dirname(path.resolve(values.output)), { recursive: true });
      fs.writeFileSync(values.output, output);
    }
    console.log(output);
    if (!result.pass) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}