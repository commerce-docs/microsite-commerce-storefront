import path from 'node:path';

export const exl = 'https://experienceleague.adobe.com/en/tools/commerce-storefront';
export const devsite = 'https://developer.adobe.com/commerce/storefront';
export const normalize = (value) => value.replace(/^\/+|\/+$/g, '');
// The devsite serves index pages only with a trailing slash and other pages only without one; the other form returns 404.
export const destinationUrl = (file) => /(^|\/)index\.md$/.test(file)
  ? `${devsite}/${file.replace(/(^|\/)index\.md$/, '$1')}`.replace(/\/*$/, '/')
  : `${devsite}/${file.replace(/\.md$/, '')}`;

export function resolveLegacy(value, legacy) {
  let url = new URL(value, `${exl}/`);
  const seen = new Set();
  while (url.origin === new URL(exl).origin) {
    const key = '/' + normalize(url.pathname.replace(new URL(exl).pathname, ''));
    const next = legacy[key] ?? legacy[`${key}/`];
    if (!next) return url;
    if (seen.has(key)) throw new Error(`Redirect cycle: ${[...seen, key].join(' -> ')}`);
    seen.add(key);
    const previous = url;
    url = new URL(next, `${exl}/`);
    if (!url.hash) url.hash = previous.hash;
    if (!url.search) url.search = previous.search;
  }
  return url;
}

export function redirectMap(rows, legacy, aliases = {}) {
  const byUrl = new Map(rows.filter((row) => row.devsite.endsWith('.md')).map((row) => [normalize(row.url), row]));
  const redirects = new Map();
  const add = (from, to, kind) => {
    if (redirects.has(from) && redirects.get(from).to !== to) throw new Error(`Conflicting redirect: ${from}`);
    redirects.set(from, { from, to, status: 301, kind });
  };
  for (const row of rows.filter((entry) => entry.sidebar)) add(`${exl}${row.url}`, destinationUrl(row.devsite), 'current');
  for (const [from, to] of Object.entries(legacy)) {
    const resolved = resolveLegacy(to, { ...legacy, ...aliases });
    const key = normalize(resolved.pathname.replace(new URL(exl).pathname, ''));
    const row = byUrl.get(key);
    if (!row && key) throw new Error(`Legacy redirect has no final page: ${from} -> ${resolved.href}`);
    add(`${exl}/${normalize(from)}/`, (row ? destinationUrl(row.devsite) : `${devsite}/`) + resolved.search + resolved.hash, 'legacy');
  }
  for (const redirect of redirects.values()) {
    if (redirects.has(redirect.to)) throw new Error(`Redirect chain: ${redirect.from}`);
  }
  return [...redirects.values()];
}

export function urlRewriter(rows, migrated, row, legacy = {}, anchors = (file, hash) => hash) {
  const byUrl = new Map(rows.filter((entry) => entry.devsite.endsWith('.md')).map((entry) => [normalize(entry.url), entry]));
  const byFile = new Map(rows.map((entry) => [entry.file, entry]));
  return (value) => {
    if (!value || /^(#|mailto:|tel:|data:)/.test(value)) return value;
    let url = new URL(value, `${exl}${row.url}`);
    if (!/^(https?:)$/.test(url.protocol)) throw new Error(`Unsupported URL: ${value}`);
    if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith(new URL(exl).pathname + '/')) url = new URL(`${exl}${value}`);
    if (url.origin !== new URL(exl).origin || !url.pathname.startsWith(new URL(exl).pathname + '/')) return url.href;
    if (/\.mdx?(#|\?|$)/.test(value) && !value.startsWith('/')) {
      const file = path.posix.normalize(path.posix.join(path.posix.dirname(row.file), value.split(/[?#]/)[0]));
      const linked = byFile.get(file);
      if (linked) url = new URL(`${exl}${linked.url}${url.search}${url.hash}`);
    }
    url = resolveLegacy(url.href, legacy);
    const linked = byUrl.get(normalize(url.pathname.replace(new URL(exl).pathname, '')));
    if (!linked || !migrated.has(linked.file)) return url.href;
    const relative = path.posix.relative(path.posix.dirname(row.devsite), linked.devsite);
    return (relative.startsWith('.') ? relative : './' + relative) + url.search + anchors(linked.file, url.hash);
  };
}

export function navigation(topics, rows, migrated) {
  const byUrl = new Map(rows.map((row) => [normalize(row.url), row]));
  const href = (value) => {
    const row = byUrl.get(normalize(value));
    return row && migrated.has(row.file) ? row.devsite : `${exl}/${normalize(value)}/`;
  };
  const label = (value) => value.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
  const link = (title, value) => `[${label(title)}](${href(value)})`;
  const lines = ['- pathPrefix:', '    - /commerce/storefront/', '', '- pages:', '    - [Storefront](index.md)',
    ...topics.map((topic) => `    - ${link(topic.label, topic.link)}`), '', '- subPages:', '    - [Storefront](index.md)'];
  const visit = (items, depth) => {
    for (const item of items) {
      const indent = ' '.repeat(depth);
      if (item.items) {
        const overview = item.items.find((child) => child.link && (child.label === 'Overview' || byUrl.get(normalize(child.link))?.devsite.endsWith('/index.md')));
        lines.push(`${indent}- ${overview ? link(item.label, overview.link) : label(item.label)}`);
        visit(item.items.filter((child) => child !== overview), depth + 2);
      } else if (item.autogenerate) {
        const children = rows.filter((row) => row.file.startsWith(normalize(item.autogenerate.directory) + '/'));
        if (item.label) lines.push(`${indent}- ${label(item.label)}`);
        for (const row of children) lines.push(`${indent}${item.label ? '  ' : ''}- ${link(row.sidebar.split(' > ').at(-1), row.url)}`);
      } else if (item.link) lines.push(`${indent}- ${link(item.label, item.link)}`);
    }
  };
  for (const topic of topics) {
    lines.push(`    - ${link(topic.label, topic.link)}`);
    visit(topic.items, 6);
    const hidden = rows.filter((row) => row.topic === topic.label && !row.sidebar && row.devsite.endsWith('.md') && migrated.has(row.file));
    for (const row of hidden) lines.push(`      - ${link(path.posix.basename(row.file, '.mdx'), row.url)}`);
  }
  return lines.join('\n') + '\n';
}
