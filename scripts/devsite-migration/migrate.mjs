import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { parse as csvParse } from 'csv-parse/sync';
import { chromium } from 'playwright';
import sharp from 'sharp';
import YAML from 'yaml';
import { anchorTargets, convert, heading, html, paragraph, parse, plain, stringify, text } from './convert.mjs';
import { exl, navigation, redirectMap, urlRewriter } from './routes.mjs';
import { generateSidebar } from '../../astro.sidebar.mjs';
import { generateRedirects } from '../../astro.redirects.mjs';

export const directory = path.dirname(fileURLToPath(import.meta.url));
export const sourceRoot = path.resolve(directory, '../..');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const inventory = () => csvParse(fs.readFileSync(path.join(directory, 'inventory.csv')), { columns: true, skip_empty_lines: true });
const aliases = JSON.parse(fs.readFileSync(path.join(directory, 'legacy-targets.json'), 'utf8'));
export const legacy = { ...generateRedirects(''), ...aliases };
const direct = new Set(['Link', 'TableWrapper', 'Aside', 'Steps']);
const descendants = (node) => [node, ...(node.children ?? []).flatMap(descendants)];

export function within(root, file) {
  const resolved = path.resolve(root, file);
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new Error(`Path escapes root: ${file}`);
  let existing = resolved;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  if (!fs.realpathSync(existing).startsWith(fs.realpathSync(root) + path.sep) && fs.realpathSync(existing) !== fs.realpathSync(root)) throw new Error(`Symlink escapes root: ${file}`);
  return resolved;
}

function readSource(file) {
  return fs.readFileSync(within(sourceRoot, file), 'utf8');
}

const anchorCache = new Map();
export function anchorHash(file, hash) {
  const id = decodeURIComponent(hash.slice(1));
  if (!id) return hash;
  // Starlight's built-in top-of-page anchor has no devsite heading; link to the page itself.
  if (id === '_top') return '';
  if (!anchorCache.has(file)) anchorCache.set(file, anchorTargets(readSource(`src/content/docs/${file}`)));
  const targets = anchorCache.get(file);
  if (!targets.has(id)) return hash;
  if (!targets.get(id)) throw new Error(`Link targets removed anchor #${id} in ${file}, which has no following heading`);
  return `#${targets.get(id)}`;
}

export function selectSamples(rows) {
  const candidates = rows.filter((row) => row.devsite.endsWith('.md')).map((row) => {
    const source = readSource(`src/content/docs/${row.file}`);
    const tree = parse(source);
    const imported = new Set(tree.children.filter((node) => node.type === 'mdxjsEsm').flatMap((node) => node.data.estree.body)
      .filter((node) => node.type === 'ImportDeclaration').flatMap((node) => node.specifiers.map((specifier) => specifier.local.name)));
    const components = new Set(descendants(tree).filter((node) => node.type.startsWith('mdxJsx') && imported.has(node.name) && !direct.has(node.name)).map((node) => node.name === 'Diagram' && node.attributes.some((attribute) => attribute.name === 'type' && attribute.value === 'mermaid') ? 'Diagram (Mermaid)' : node.name));
    return { row, components, size: source.length };
  }).sort((first, second) => first.size - second.size);
  const selected = new Map();
  const coverage = {};
  for (const candidate of candidates) for (const name of candidate.components) {
    if (coverage[name]) continue;
    coverage[name] = candidate.row.file;
    selected.set(candidate.row.file, candidate.row);
  }
  const baseline = candidates.find((candidate) => candidate.row.tier === '0');
  if (baseline) selected.set(baseline.row.file, baseline.row);
  return { rows: [...selected.values()], coverage };
}

function importedFile(value, sourceFile) {
  const file = value.split('?')[0];
  const prefixes = { '@images/': ['public/images/', 'src/images/', 'src/assets/images/'], '@assets/': ['src/content/docs/assets/'], '@components/': ['src/components/'] };
  const alias = Object.keys(prefixes).find((prefix) => file.startsWith(prefix));
  const candidates = alias ? prefixes[alias].map((prefix) => prefix + file.slice(alias.length))
    : file.startsWith('src/') ? [file] : [path.posix.join(path.posix.dirname(sourceFile), file)];
  const result = candidates.find((candidate) => fs.existsSync(within(sourceRoot, candidate)));
  if (!result) throw new Error(`Missing source asset: ${value} from ${sourceFile}`);
  return result;
}

export function convertPage(row, rows, migrated) {
  const assets = new Map();
  const components = new Set();
  const rewriteOtherPage = urlRewriter(rows, migrated, row, legacy, anchorHash);
  const rewriteUrl = (value) => (value?.startsWith('#') ? anchorHash(row.file, value) || '#' : rewriteOtherPage(value));
  const asset = (value, sourceFile) => {
    if (/^https?:\/\//.test(value)) return value;
    const file = value.startsWith('/') ? `public/${value.split(/[?#]/)[0].replace(/^\/+/, '')}` : importedFile(value, sourceFile);
    const bytes = fs.readFileSync(within(sourceRoot, file));
    const destination = `${row.devsite.split('/')[0]}/images/${digest(bytes).slice(0, 12)}-${path.posix.basename(file)}`;
    assets.set(destination, bytes);
    const relative = path.posix.relative(path.posix.dirname(row.devsite), destination);
    return relative.startsWith('.') ? relative : './' + relative;
  };
  const table = (values) => [{
    type: 'table', align: values[0].map(() => null), children: values.map((cells, rowIndex) => ({
      type: 'tableRow', children: cells.map((cell) => ({
        type: 'tableCell', children: typeof cell === 'object' && cell !== null
          ? [{ type: 'link', url: rewriteUrl(cell.link), children: [text(cell.text)] }]
          : [text(rowIndex ? String(cell) : String(cell).replace(/\(code\)|\d+px/g, '').trim())]
      }))
    }))
  }];
  const active = new Set();
  const render = (sourceFile, fragment = false) => {
    if (active.has(sourceFile)) throw new Error(`Circular partial: ${sourceFile}`);
    active.add(sourceFile);
    const result = convert(readSource(sourceFile), {
      fragment, rewriteUrl, image: (value) => asset(value, sourceFile),
      resolveImport: (value) => {
        const file = importedFile(value, sourceFile);
        return value.endsWith('?raw') ? readSource(file) : { src: asset(value, sourceFile) };
      },
      include: (value) => render(importedFile(value, sourceFile), true).tree.children,
      component: ({ node, name, props, children, transform }) => {
        components.add(name);
        if (name === 'style') return [];
        if (['ul', 'ol'].includes(name)) return [{ type: 'list', ordered: name === 'ol', children: children() }];
        if (name === 'li') {
          const content = children();
          return [{ type: 'listItem', children: content.some((child) => child.type === 'paragraph') ? content : [paragraph(content)] }];
        }
        if (name === 'table') {
          const inline = (nodes) => nodes.flatMap((child, index) => {
            if (child.type === 'paragraph') return [...(index ? [html('\\<br/>')] : []), ...inline(child.children)];
            if (child.type === 'list') return child.children.flatMap((item, itemIndex) => [...(itemIndex ? [html('\\<br/>')] : []), text('\u2022 '), ...inline(item.children)]);
            return [child];
          });
          if (descendants(node).some((child) => child !== node && child.name === 'table')) throw new Error('Nested HTML tables require manual conversion');
          const attribute = (cell, name) => {
            const value = cell.attributes?.find((entry) => entry.name?.toLowerCase() === name)?.value;
            return typeof value === 'object' && value !== null ? value.value : value;
          };
          if (descendants(node).some((child) => ['td', 'th'].includes(child.name) && attribute(child, 'rowspan') !== undefined)) throw new Error('HTML table row spans require manual conversion');
          // Markdown has no column spans; pad with empty cells so renderers keep every column.
          const cells = (cell) => [{ type: 'tableCell', children: inline(transform(cell.children)) },
            ...Array.from({ length: Math.max(1, Number(attribute(cell, 'colspan')) || 1) - 1 }, () => ({ type: 'tableCell', children: [] }))];
          const content = descendants(node).filter((child) => child.name === 'tr').map((entry) => ({ type: 'tableRow', children: descendants(entry).filter((child) => ['td', 'th'].includes(child.name)).flatMap(cells) }));
          if (!content.length || content.some((entry) => !entry.children.length)) throw new Error('HTML table has no readable rows or cells');
          return [{ type: 'table', align: content[0].children.map(() => null), children: content }];
        }
        if (['Tasks', 'Task', 'TaskSection', 'Callouts', 'FileTree', 'Options', 'Option', 'CardGrid', 'CodeExample', 'Checklist', 'figure'].includes(name) && props.code === undefined) return children();
        if (name === 'Badge' && node.type === 'mdxJsxFlowElement') return [paragraph([{ type: 'emphasis', children: props.text ? [text(props.text)] : children() }])];
        if (['Term', 'Badge'].includes(name)) return props.text ? [text(props.text)] : children();
        if (name === 'ExternalLink') return [{ type: 'link', url: rewriteUrl(props.href ?? props.link), children: props.text ? [text(props.text)] : children() }];
        if (name === 'Card') return [...(props.title ? [heading(props.title, 3)] : []), ...children()];
        if (name === 'LinkCard') {
          // Starlight renders LinkCard descriptions as HTML; the source uses only <code>.
          const description = (props.description ?? '').split(/<code>(.*?)<\/code>/).map((part, index) => (index % 2 ? { type: 'inlineCode', value: part } : text(part))).filter((node) => node.value);
          if (description.some((node) => node.type === 'text' && /<[a-z]/i.test(node.value))) throw new Error('Manual conversion required for HTML in a LinkCard description');
          return [paragraph([{ type: 'link', url: rewriteUrl(props.link ?? props.href), children: [text(props.title)] }]), ...(description.length ? [paragraph(description)] : [])];
        }
        if (name === 'Tabs') {
          const items = (node.children ?? []).filter((child) => child.name === 'TabItem');
          if (!items.length) throw new Error('Tabs has no TabItem children');
          const content = transform(items);
          const bodies = content.filter((child) => child.type === 'blockquote');
          // The devsite Tab block cannot hold tables, so those tabs become stacked headed sections.
          if (bodies.some((body) => descendants(body).some((child) => child.type === 'table'))) return content.flatMap((child) => child.type === 'blockquote' ? child.children : [child]);
          const mixedCode = bodies.some((body) => {
            const nodes = descendants(body);
            return nodes.some((child) => child.type === 'code') && nodes.some((child) => child.type === 'paragraph');
          });
          return [html(`<Tab orientation="horizontal" slots="heading, content" repeat="${items.length}"${mixedCode ? ' variant="card-panels"' : ''} />`), ...content];
        }
        if (name === 'TabItem') return [heading(props.label, 3), { type: 'blockquote', tabBody: true, children: children() }];
        if (['Code', 'CodeInclude', 'CodeImport', 'CodeExample', 'CollapsibleCode'].includes(name)) return [
          ...(props.title ? [paragraph([{ type: 'strong', children: [text(props.title)] }])] : []),
          { type: 'code', lang: ({ ts: 'typescript', js: 'javascript', sh: 'bash', html: 'markup', text: 'markup' })[props.lang] ?? props.lang ?? 'javascript', value: props.code ?? plain(node) },
        ];
        if (name === 'OptionsTable') return table(props.options);
        if (name === 'ColorTokenList') return table([['Token', 'Value'], ...(props.tokens ?? props.colors).map((token) => [token.name, token.value])]);
        if (name === 'Diagram') {
          if (props.type === 'mermaid' && !props.code) throw new Error('Mermaid diagram has no code');
          return [...(props.type === 'mermaid' ? [{ type: 'code', lang: 'mermaid', value: props.code, imageAlt: props.caption }] : children()), ...(props.caption ? [paragraph([text(props.caption)])] : [])];
        }
        if (['ComponentPreview', 'Screenshot'].includes(name)) {
          const src = props.src?.src ?? props.src;
          if (!src || !props.alt) throw new Error(`${name} requires an image and descriptive alt text`);
          return [paragraph([{ type: 'image', url: typeof props.src === 'object' ? src : asset(src, sourceFile), alt: props.alt }])];
        }
        if (name === 'IFrame') return [html(`<iframe src="${exl}/storybook-static/iframe.html?id=${encodeURIComponent(props.src)}"/>`)];
        if (name === 'iframe') {
          if (!/^https:\/\//.test(props.src ?? '')) throw new Error('iframe requires an https src');
          return [html(`<iframe src="${props.src}"/>`)];
        }
        if (name === 'IconGallery') return [{
          type: 'list', ordered: false, children:
            fs.readdirSync(path.join(sourceRoot, 'src/assets/sdk-icons')).filter((file) => file.endsWith('.svg')).sort().map((file) => ({
              type: 'listItem', children: [paragraph([
                { type: 'image', url: asset(`src/assets/sdk-icons/${file}`, sourceFile), alt: file.slice(0, -4) + ' icon' },
                text(' '), { type: 'inlineCode', value: file.slice(0, -4) },
              ])]
            })),
        }];
        throw new Error(`Manual conversion required for <${name}>`);
      },
    });
    active.delete(sourceFile);
    return result;
  };
  const result = render(`src/content/docs/${row.file}`);
  return { ...result, assets, components: [...components].sort() };
}

export const manifestPath = (target) => path.join(target, 'migration', 'manifest.json');
export const readManifest = (target) => fs.existsSync(manifestPath(target)) ? JSON.parse(fs.readFileSync(manifestPath(target), 'utf8')) : { version: 1, pages: [] };
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); };

export async function renderMermaid(code) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2000, height: 1200 }, deviceScaleFactor: 2 });
    await page.setContent('<html><body style="margin:0;background:white"></body></html>');
    const require = createRequire(import.meta.url);
    await page.addScriptTag({ path: path.join(path.dirname(require.resolve('mermaid')), 'mermaid.min.js') });
    await page.evaluate(async (source) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', flowchart: { htmlLabels: false } });
      const { svg } = await mermaid.render('migration-diagram', source);
      document.body.innerHTML = svg;
      const element = document.querySelector('svg');
      const box = element.viewBox.baseVal;
      element.style.maxWidth = 'none';
      element.style.width = `${Math.ceil(box.width)}px`;
      element.style.height = `${Math.ceil(box.height)}px`;
      await document.fonts.ready;
    }, code);
    return await page.locator('svg').screenshot({ type: 'png' });
  } finally { await browser.close(); }
}

export async function prepareImages(result, row) {
  for (const node of descendants(result.tree)) if (node.type === 'code' && node.lang === 'mermaid') {
    const basename = `${row.devsite.split('/')[0]}/images/${digest(node.value).slice(0, 12)}-diagram`;
    result.assets.set(basename + '.mmd', Buffer.from(node.value + '\n'));
    result.assets.set(basename + '.png', await renderMermaid(node.value));
    const relative = path.posix.relative(path.posix.dirname(row.devsite), basename + '.png');
    node.children = [{ type: 'image', url: relative.startsWith('.') ? relative : './' + relative, alt: node.imageAlt ?? `${result.metadata.title} diagram` }];
    node.type = 'paragraph';
    delete node.value;
    delete node.lang;
    delete node.imageAlt;
  }
  const replacements = new Map();
  for (const [file, bytes] of [...result.assets]) {
    if (!file.endsWith('.svg')) continue;
    const png = await sharp(bytes, { density: 144 }).resize({ width: 2000, withoutEnlargement: true }).png().toBuffer();
    const destination = `${row.devsite.split('/')[0]}/images/${digest(png).slice(0, 12)}-${path.posix.basename(file).replace(/^[a-f0-9]{12}-/, '').replace(/\.svg$/, '.png')}`;
    result.assets.set(destination, png);
    const relative = (value) => {
      const link = path.posix.relative(path.posix.dirname(row.devsite), value);
      return link.startsWith('.') ? link : './' + link;
    };
    replacements.set(relative(file), relative(destination));
  }
  for (const node of descendants(result.tree)) if (node.type === 'image' && replacements.has(node.url)) node.url = replacements.get(node.url);
  result.markdown = `---\n${YAML.stringify(result.metadata)}---\n\n${stringify(result.tree.children)}`;
  return result;
}

export function devsiteFrontmatter(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  const { title, description, ...rest } = (match && YAML.parse(match[1])) ?? {};
  return Object.keys(rest).length ? rest : undefined;
}

export async function run(command, options) {
  const rows = inventory();
  if (command === 'redirects') {
    const entries = redirectMap(rows, generateRedirects(''), aliases);
    const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
    write(path.resolve(options.output ?? path.join(directory, 'redirects.csv')), 'from,to,status,kind\n' + entries.map((entry) => ['from', 'to', 'status', 'kind'].map((key) => quote(entry[key])).join(',')).join('\n') + '\n');
    return { redirects: entries.length };
  }
  if (!options.target) throw new Error('--target is required');
  const target = fs.realpathSync(path.resolve(options.target));
  if (!fs.existsSync(path.join(target, 'src/pages/config.md'))) throw new Error('Target is not a devsite repository');
  const manifest = readManifest(target);
  const samples = options.samples ? selectSamples(rows) : null;
  const requested = [...(samples?.rows ?? []), ...rows.filter((row) => (options.group && row.group === options.group) || options.page?.includes(row.file))];
  const selected = [...new Map([...requested, ...rows.filter((row) => manifest.pages.some((entry) => entry.page === row.file))].map((row) => [row.file, row])).values()];
  if (command === 'config') {
    write(path.join(target, 'src/pages/config.md'), navigation(generateSidebar(), rows, new Set(manifest.pages.map((page) => page.page))));
    return { pages: manifest.pages.length };
  }
  if (command !== 'convert') throw new Error(`Unknown command: ${command}`);
  if (!requested.length) throw new Error('Select --group, --page or --samples');
  const migrated = new Set([...manifest.pages.map((page) => page.page), ...selected.map((row) => row.file)]);
  const planned = [];
  const errors = [];
  const diagrams = new Map();
  for (const row of selected) {
    try {
      if (!row.devsite.endsWith('.md')) continue;
      if (row.tier !== '0' && !options.samples && !options.components && !manifest.pages.some((entry) => entry.page === row.file)) throw new Error('Use --components after reviewing the component conversion rules');
      const sourceFile = `src/content/docs/${row.file}`;
      const source = readSource(sourceFile);
      const committed = execFileSync('git', ['show', `${row.sha}:${sourceFile}`], { cwd: sourceRoot, encoding: 'utf8' });
      if (source !== committed) throw new Error('Source differs from inventory sha; regenerate inventory on release');
      const result = await prepareImages(convertPage(row, rows, migrated), row);
      // Diagram names hash the Mermaid source, but renders are not byte-stable; keep the first PNG for a given source.
      for (const file of [...result.assets.keys()].filter((name) => name.endsWith('-diagram.png'))) {
        const existingDiagram = within(path.join(target, 'src/pages'), file);
        if (!diagrams.has(file) && fs.existsSync(existingDiagram)) diagrams.set(file, fs.readFileSync(existingDiagram));
        if (diagrams.has(file)) result.assets.set(file, diagrams.get(file));
        else diagrams.set(file, result.assets.get(file));
      }
      const output = within(path.join(target, 'src/pages'), row.devsite);
      const previous = manifest.pages.find((entry) => entry.page === row.file);
      const existing = fs.existsSync(output) && fs.statSync(output).size ? fs.readFileSync(output, 'utf8') : null;
      const adopted = Boolean(existing && !previous && options.adopt?.includes(row.devsite));
      const kept = adopted ? devsiteFrontmatter(existing) : previous?.frontmatter;
      if (kept) {
        result.metadata = { ...result.metadata, ...kept };
        result.markdown = `---\n${YAML.stringify(result.metadata)}---\n\n${stringify(result.tree.children)}`;
      }
      if (existing && !adopted && digest(existing) !== previous?.outputHash && existing !== result.markdown) throw new Error('Refusing to overwrite an unowned or edited target page');
      planned.push({ row, result, output, entry: { page: row.file, url: row.url, devsite: row.devsite, sha: row.sha, sourceHash: digest(source), outputHash: digest(result.markdown), ...(kept ? { frontmatter: kept } : {}), components: result.components, assets: [...result.assets.keys()], assetHashes: Object.fromEntries([...result.assets].map(([file, bytes]) => [file, digest(bytes)])) } });
    } catch (error) { errors.push(`${row.file}: ${error.message}`); }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  const config = navigation(generateSidebar(), rows, migrated);
  if (options['dry-run']) return { pages: planned.length, coverage: samples?.coverage };
  for (const { result } of planned) for (const [file, bytes] of result.assets) {
    const assetPath = within(path.join(target, 'src/pages'), file);
    if (fs.existsSync(assetPath) && digest(fs.readFileSync(assetPath)) !== digest(bytes)) throw new Error(`Asset collision: ${file}`);
  }
  for (const { result, output, entry } of planned) {
    write(output, result.markdown);
    for (const [file, bytes] of result.assets) {
      const assetPath = within(path.join(target, 'src/pages'), file);
      if (fs.existsSync(assetPath) && digest(fs.readFileSync(assetPath)) !== digest(bytes)) throw new Error(`Asset collision: ${file}`);
      write(assetPath, bytes);
    }
    manifest.pages = manifest.pages.filter((page) => page.page !== entry.page).concat(entry);
  }
  manifest.pages.sort((first, second) => first.page.localeCompare(second.page));
  write(manifestPath(target), JSON.stringify(manifest, null, 2) + '\n');
  write(path.join(target, 'src/pages/config.md'), config);
  if (samples) write(path.join(target, 'migration/samples.json'), JSON.stringify(samples.coverage, null, 2) + '\n');
  return { pages: planned.length, assets: planned.reduce((count, page) => count + page.result.assets.size, 0), coverage: samples?.coverage };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { target: { type: 'string' }, group: { type: 'string' }, page: { type: 'string', multiple: true }, samples: { type: 'boolean' }, components: { type: 'boolean' }, adopt: { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' }, output: { type: 'string' } } });
    console.log(JSON.stringify(await run(positionals[0], values), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
