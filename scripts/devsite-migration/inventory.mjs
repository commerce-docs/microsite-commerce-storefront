import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateSidebar } from '../../astro.sidebar.mjs';
import { generateRedirects } from '../../astro.redirects.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const root = path.join(repo, 'src/content/docs');
const outOfScope = new Set(['playgrounds', 'index.mdx', '404.md']);
const direct = new Set(['Link', 'TableWrapper', 'Aside', 'Steps']);
const mapped = new Set(['Tabs', 'TabItem', 'Card', 'CardGrid', 'LinkCard', 'Code', 'IFrame', 'CollapsibleCode', 'Screenshot']);
const topicFolder = { Developers: 'developers', Authors: 'authors', 'How-tos': 'how-tos', 'API Reference': 'api-reference', Releases: 'releases' };
const flatTopics = new Set(['How-tos', 'Releases']);
const folderOverride = JSON.parse(fs.readFileSync(path.join(here, 'folder-overrides.json'), 'utf8'));
const slugify = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = (value) => value.replace(/#.*$/, '').replace(/^\/+|\/+$/g, '').toLowerCase();
const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(path.join(directory, entry.name)) : /\.mdx?$/.test(entry.name) ? [path.join(directory, entry.name)] : []);

const pages = new Map();
for (const file of walk(root)) {
  const rel = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  const slug = text.match(/^---[\s\S]*?^slug:\s*['"]?([^'"\n]+)/m)?.[1];
  const url = norm(slug ?? rel.replace(/\.mdx?$/, '').replace(/(^|\/)index$/, ''));
  if (pages.has(url)) throw new Error(`Duplicate published URL: ${url}`);
  pages.set(url, { rel, text });
}

const nav = new Map();
const unresolved = [];
for (const topic of generateSidebar()) {
  const folder = topicFolder[topic.label];
  const visit = (items, groups) => items.forEach((item) => {
    if (item.items) return visit(item.items, [...groups, item.label]);
    const urls = item.autogenerate
      ? [...pages.keys()].filter((url) => pages.get(url).rel.startsWith(norm(item.autogenerate.directory) + '/'))
      : [norm(item.link)];
    for (const url of urls) {
      if (!pages.has(url)) { unresolved.push(`${topic.label} > ${[...groups, item.label].join(' > ')} -> /${url}/`); continue; }
      if (nav.has(url) && url === norm(topic.link)) continue;
      const folders = flatTopics.has(topic.label) ? [] : groups.map((group) => folderOverride[group] ?? slugify(group));
      const last = url.split('/').pop();
      const isTopicHome = url === norm(topic.link);
      const isGroupHome = folders.length > 0 && (item.label === 'Overview' || last === folders.at(-1));
      const devsite = isTopicHome ? `${folder}/index.md`
        : flatTopics.has(topic.label) && url.startsWith(`${folder}/`) ? `${url}.md`
          : [folder, ...folders, isGroupHome ? 'index' : last].join('/') + '.md';
      nav.set(url, { topic: topic.label, groups, sidebar: [...groups, item.label].join(' > '), devsite, order: nav.size });
    }
  });
  visit([{ label: topic.label, link: topic.link }].concat(topic.items), []);
}

const orphan = (rel) => {
  const name = path.basename(rel).replace(/\.mdx?$/, '');
  if (rel.startsWith('videos/')) return { topic: 'Developers', groups: ['Drop-ins'], sidebar: '', devsite: name.startsWith('_') ? '(inline)' : `developers/dropins/videos/${name}.md` };
  if (rel === 'dropins/order/containers/_order-status.mdx') return { topic: 'API Reference', groups: ['B2C Drop-Ins', 'Order'], sidebar: '', devsite: '(inline)' };
  if (rel === 'merchants/storefront-builder/commerce-picker.mdx') return { topic: 'Authors', groups: ['Getting started', 'Visual editing'], sidebar: '', devsite: 'authors/getting-started/visual-editing/commerce-picker.md' };
  throw new Error(`Page has no migration destination: ${rel}`);
};
if (nav.has('videos')) nav.get('videos').devsite = 'developers/dropins/videos/index.md';

const topicStory = { Releases: 'S3', Authors: 'S4', Developers: 'S8', 'How-tos': 'S9' };
const apiStory = { 'B2B Drop-Ins': 'S5', 'B2C Drop-Ins': 'S6' };
const splitGroups = new Set(['B2B Drop-Ins', 'B2C Drop-Ins', 'Storefront SDK']);
const storyOf = (entry) => topicStory[entry.topic] ?? apiStory[entry.groups[0]] ?? 'S7';
const groupOf = (entry) => entry.topic === 'API Reference' && splitGroups.has(entry.groups[0]) ? entry.groups.slice(0, 2) : entry.groups.slice(0, 1);
const rows = [];
for (const [url, { rel, text }] of pages) {
  if (outOfScope.has(rel.split('/')[0])) continue;
  const used = new Set();
  for (const match of text.matchAll(/^import\s+(?:\{([^}]+)\}|(\w+))\s+from/gm)) {
    const names = match[1] ? match[1].split(',').map((name) => name.trim().split(/\s+as\s+/).pop()) : [match[2]];
    names.filter(Boolean).forEach((name) => new RegExp(`<${name}\\b`).test(text) && used.add(name));
  }
  const rest = [...used].filter((name) => !direct.has(name)).sort();
  const tier = rest.length === 0 ? 0 : rest.every((name) => mapped.has(name)) ? 1 : 2;
  const sha = execFileSync('git', ['log', '-1', '--format=%H', 'release', '--', `src/content/docs/${rel}`], { cwd: repo, encoding: 'utf8' }).trim();
  if (!sha) throw new Error(`No source revision: ${rel}`);
  const entry = nav.get(url) ?? { ...orphan(rel), order: Infinity };
  rows.push({ ...entry, url: `/${url}/`, file: rel, tier, components: rest.join(' '), sha });
}
rows.sort((first, second) => first.order - second.order);
const groupMap = new Map();
for (const row of rows) {
  const story = storyOf(row);
  const group = groupOf(row);
  const standalone = row.topic === 'API Reference' && splitGroups.has(group[0]) ? group.length < 2 : group.length === 0;
  const key = standalone ? `${story}.0` : `${story}:${group.join(' > ')}`;
  if (!groupMap.has(key)) groupMap.set(key, { story, id: standalone ? key : null, name: standalone ? 'Overview pages' : group.at(-1), rows: [] });
  groupMap.get(key).rows.push(row);
}
const share = (group) => group.rows.filter((row) => row.tier === 0).length / group.rows.length;
const next = {};
[...groupMap.values()].filter((group) => !group.id)
  .sort((first, second) => share(second) - share(first) || first.rows.length - second.rows.length)
  .forEach((group) => (group.id = `${group.story}.${(next[group.story] = (next[group.story] ?? 0) + 1)}`));
for (const group of groupMap.values()) group.rows.forEach((row) => (row.group = group.id));
rows.sort((first, second) => first.group.localeCompare(second.group, 'en', { numeric: true }) || first.order - second.order);

const destinations = new Set();
for (const row of rows.filter((entry) => entry.devsite.endsWith('.md'))) {
  if (destinations.has(row.devsite)) throw new Error(`Destination collision: ${row.devsite}`);
  destinations.add(row.devsite);
}
if (unresolved.length) throw new Error(`Unresolved sidebar links:\n${unresolved.join('\n')}`);
const quote = (value) => /[",\r\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : value;
const csv = (file, header, data) => fs.writeFileSync(path.join(here, file), [header.join(','), ...data.map((entry) => header.map((column) => quote(entry[column])).join(','))].join('\n') + '\n');
csv('inventory.csv', ['group', 'topic', 'sidebar', 'url', 'devsite', 'file', 'tier', 'components', 'sha'], rows);
const groups = [...groupMap.values()].map((group) => ({ id: group.id, name: group.name, pages: group.rows.length, tier0: group.rows.filter((row) => row.tier === 0).length }))
  .sort((first, second) => first.id.localeCompare(second.id, 'en', { numeric: true }));
csv('groups.csv', ['id', 'name', 'pages', 'tier0'], groups);
console.log(`pages: ${rows.length}; sidebar: ${rows.filter((row) => row.sidebar).length}; groups: ${groups.length}; legacy redirects: ${Object.keys(generateRedirects('')).length}`);