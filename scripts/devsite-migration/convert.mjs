import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMdx from 'remark-mdx';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import remarkDirective from 'remark-directive';
import GithubSlugger from 'github-slugger';
import YAML from 'yaml';

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMdx).use(remarkFrontmatter).use(remarkDirective);
// The devsite linter rejects unescaped `{` in text.
const printer = unified().use(remarkGfm).use(remarkStringify, { bullet: '-', fences: true, listItemIndent: 'one', resourceLink: true, unsafe: [{ character: '{', inConstruct: 'phrasing' }] });
export const parse = (source) => parser.parse(source);
export const stringify = (children) => printer.stringify({ type: 'root', children });
export const text = (value) => ({ type: 'text', value: String(value) });
export const paragraph = (children) => ({ type: 'paragraph', children });
export const heading = (value, depth = 2) => ({ type: 'heading', depth, children: [text(value)] });
export const html = (value) => ({ type: 'html', value });
export const plain = (node) => node.value ?? (node.children ?? []).map(plain).join('');
export const comment = (value) => html(`[//]: # "${value.trim().replace(/\s+/g, ' ').replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`);
const walk = (node) => [node, ...(node.children ?? []).flatMap(walk)];
const phrasing = new Set(['text', 'strong', 'emphasis', 'delete', 'inlineCode', 'link', 'image', 'break']);
// A single inline node among block nodes makes the serializer print the whole container as one line.
const wrapPhrasing = (nodes) => nodes.reduce((output, node) => {
  if (!phrasing.has(node.type)) return [...output, node];
  const last = output.at(-1);
  if (last?.wrappedPhrasing) last.children.push(node);
  else output.push({ type: 'paragraph', children: [node], wrappedPhrasing: true });
  return output;
}, []).map(({ wrappedPhrasing, ...node }) => node);
const lineRanges = (value) => value.replace(/'[^']*':/g, '').replace(/\s/g, '');
const lineSet = (value) => new Set(lineRanges(value).split(',').flatMap((range) => {
  const [start, end = start] = range.split('-').map(Number);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) throw new Error(`Unsupported code line range: ${value}`);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}));

// The devsite renders only `lang-data-line="…"` highlighting, so Expressive Code titles and del/ins markers are rewritten.
export function codeBlock(node) {
  const title = node.meta.match(/\btitle=(["'])(.*?)\1/)?.[2];
  const marker = (name) => node.meta.match(new RegExp(`\\b${name}=\\{([^}]*)\\}`))?.[1];
  const [del, ins] = [marker('del'), marker('ins')];
  const code = { ...node, meta: node.meta.replace(/\b(title=(["']).*?\2|(del|ins)=\{[^}]*\})/g, '').trim() || null };
  if (del) {
    const removed = lineSet(del), added = ins ? lineSet(ins) : new Set();
    code.lang = 'diff';
    code.value = node.value.split('\n').map((line, index) => {
      const prefix = removed.has(index + 1) ? '-' : added.has(index + 1) ? '+' : ' ';
      return prefix === ' ' && !line ? '' : prefix + line;
    }).join('\n');
  } else if (ins && lineSet(ins).size) code.lang = `${node.lang ?? 'text'}-data-line="${lineRanges(ins)}"`;
  return [...(title ? [paragraph([{ type: 'strong', children: [text(title)] }])] : []), code];
}
const anchorId = (node) => ['mdxJsxFlowElement', 'mdxJsxTextElement'].includes(node.type) && node.name === 'a'
  && !node.attributes?.some((attribute) => attribute.name === 'href')
  ? node.attributes?.find((attribute) => ['id', 'name'].includes(attribute.name))?.value : undefined;
const anchorIds = (node) => anchorId(node) ? [anchorId(node)] : node.type === 'paragraph'
  && node.children.every((child) => anchorId(child) || (child.type === 'text' && !child.value.trim())) ? node.children.map(anchorId).filter(Boolean) : [];

// Maps each named anchor to the devsite ID of the heading that directly follows it; otherwise to its enclosing section heading, or null.
export function anchorTargets(source) {
  const tree = parse(source);
  const metadata = YAML.parse(tree.children.find((node) => node.type === 'yaml')?.value ?? '') ?? {};
  const slugger = new GithubSlugger();
  if (metadata.title) slugger.slug(String(metadata.title));
  const slugs = new Map(walk(tree).filter((node) => node.type === 'heading').map((node) => [node, slugger.slug(plain(node))]));
  const targets = new Map(walk(tree).map(anchorId).filter(Boolean).map((id) => [id, null]));
  tree.children.forEach((node, index) => {
    let next = index + 1;
    while (tree.children[next] && anchorIds(tree.children[next]).length) next++;
    if (tree.children[next]?.type === 'heading') for (const id of anchorIds(node)) targets.set(id, slugs.get(tree.children[next]));
  });
  let section = null;
  for (const node of walk(tree)) {
    if (slugs.has(node)) section = slugs.get(node);
    const id = anchorId(node);
    if (id && targets.get(id) === null) targets.set(id, section);
  }
  return targets;
}

const slotSpan = (node) => {
  if (node.type !== 'html' || !/^<(InlineAlert|Tab)\b/.test(node.value)) return 0;
  return (/\bslots="([^"]*)"/.exec(node.value)?.[1].split(',').length ?? 0) * Number(/\brepeat="(\d+)"/.exec(node.value)?.[1] ?? 1);
};

function extractNotes(root) {
  const notes = [];
  const visit = (node, ancestors) => {
    for (let index = 0; index < (node.children ?? []).length; index++) {
      const child = node.children[index];
      if (child.type !== 'note') { visit(child, [...ancestors, node]); continue; }
      const [previous, next] = [node.children[index - 1], node.children[index + 1]];
      if (previous?.type === 'text' && (!next || (next.type === 'text' && /^[\s.,;:!?)]/.test(next.value)))) previous.value = previous.value.trimEnd();
      node.children.splice(index--, 1);
      notes.push({ value: child.value, container: [...ancestors, node].reverse().find((entry) => ['listItem', 'tableRow', 'paragraph', 'heading'].includes(entry.type)) });
    }
  };
  visit({ children: [root] }, []);
  return notes.map(({ value, container }) => {
    const source = ['listItem', 'tableRow'].includes(container?.type) ? container.children[0] : container;
    const lead = source?.children?.[0]?.type === 'strong' ? source.children[0] : null;
    const words = plain(lead ?? source ?? { value: '' }).trim().split(/\s+/).filter(Boolean);
    const truncated = !lead && words.length > 6;
    const label = words.slice(0, truncated ? 6 : undefined).join(' ').replace(/[\s.,;:!?]+$/, '') + (truncated ? '...' : '');
    return comment(label ? `${label}: ${value.trim()}` : value);
  });
}

// Inline comments cannot stay mid-sentence, so they follow their block or custom-block slot group.
function relocateNotes(nodes) {
  const output = [];
  let pending = [];
  let remaining = 0;
  for (const node of nodes) {
    const span = slotSpan(node);
    pending.push(...extractNotes(node));
    output.push(node);
    if (span) remaining = span; else if (remaining) remaining--;
    if (!remaining) { output.push(...pending); pending = []; }
  }
  return [...output, ...pending];
}

export function literal(node, resolve = () => { throw new Error('Manual conversion required for identifier'); }) {
  if (node?.type === 'Literal') return node.value;
  if (node?.type === 'Identifier') return resolve(node.name);
  if (node?.type === 'TemplateLiteral') return node.quasis.map((part, index) => part.value.cooked + (node.expressions[index] ? literal(node.expressions[index], resolve) : '')).join('');
  if (node?.type === 'MemberExpression' && !node.computed) return literal(node.object, resolve)[node.property.name];
  if (node?.type === 'ArrayExpression') return node.elements.map((entry) => literal(entry, resolve));
  if (node?.type === 'ObjectExpression') return Object.fromEntries(node.properties.map((property) => {
    if (property.type !== 'Property' || property.computed) throw new Error('Unsupported object expression');
    return [property.key.name ?? property.key.value, literal(property.value, resolve)];
  }));
  if (node?.type === 'UnaryExpression' && node.operator === '-') return -literal(node.argument);
  // The storefront's setBasePath() only prefixes the site base path; links are rewritten from the root-relative path.
  if (node?.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'setBasePath' && node.arguments.length === 1) return literal(node.arguments[0], resolve);
  throw new Error(`Manual conversion required for ${node?.type ?? 'expression'}`);
}

export function attributes(node, resolve) {
  return Object.fromEntries((node.attributes ?? []).map((attribute) => {
    if (attribute.type !== 'mdxJsxAttribute') throw new Error('Manual conversion required for spread attributes');
    return [attribute.name, attribute.value === null ? true : typeof attribute.value === 'string'
      ? attribute.value : literal(attribute.value.data?.estree?.body?.[0]?.expression, resolve)];
  }));
}

export function convert(source, options = {}) {
  const tree = parse(source);
  const metadata = YAML.parse(tree.children.find((node) => node.type === 'yaml')?.value ?? '') ?? {};
  if (!metadata.title && !options.fragment) throw new Error('A title is required');
  const imports = new Map();
  const values = new Map([['frontmatter', metadata]]);
  const resolve = (name) => {
    if (values.has(name)) return values.get(name);
    if (imports.has(name) && options.resolveImport) return options.resolveImport(imports.get(name));
    throw new Error(`Manual conversion required for identifier ${name}`);
  };
  for (const node of tree.children.filter((entry) => entry.type === 'mdxjsEsm')) {
    for (const declaration of node.data.estree.body) {
      if (declaration.type === 'ImportDeclaration') {
        for (const specifier of declaration.specifiers) imports.set(specifier.local.name, declaration.source.value);
      } else if (declaration.type === 'ExportNamedDeclaration' && declaration.declaration?.type === 'VariableDeclaration') {
        for (const variable of declaration.declaration.declarations) values.set(variable.id.name, literal(variable.init, resolve));
      } else throw new Error('Manual conversion required for executable MDX');
    }
  }
  const url = options.rewriteUrl ?? ((value) => value);
  const transform = (nodes) => nodes.flatMap((node) => {
    if (['yaml', 'mdxjsEsm'].includes(node.type)) return [];
    // Starlight renders unhandled bare text directives, such as the ":1" in "3:1", as literal text.
    if (node.type === 'textDirective' && !node.children?.length && !Object.keys(node.attributes ?? {}).length) return [text(`:${node.name}`)];
    if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
      if (/^\s*\/\*[\s\S]*\*\/\s*$/.test(node.value)) {
        const value = node.value.trim().slice(2, -2);
        return [node.type === 'mdxFlowExpression' ? comment(value) : { type: 'note', value }];
      }
      return [text(literal(node.data?.estree?.body?.[0]?.expression, resolve))];
    }
    if (node.type === 'containerDirective') {
      const variant = { note: 'info', tip: 'info', caution: 'warning', warning: 'warning', danger: 'error' }[node.name];
      if (!variant) throw new Error(`Unsupported directive: ${node.name}`);
      const label = node.children[0]?.data?.directiveLabel ? node.children[0] : null;
      const content = [heading(label ? plain(label) : node.name[0].toUpperCase() + node.name.slice(1), 3), ...transform(node.children.slice(label ? 1 : 0))];
      return [html(`<InlineAlert slots="${content.map((child, index) => child.type === 'heading' ? 'heading' : child.type === 'code' ? 'code' : `text${index}`).join(', ')}" variant="${variant}" />`), ...content];
    }
    if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
      const name = node.name;
      if (options.include && imports.get(name)?.endsWith('.mdx')) return options.include(imports.get(name));
      const props = attributes(node, resolve);
      const children = () => transform(node.children ?? []);
      if (['Steps', 'TableWrapper'].includes(name) || name === null) return children();
      if (name === 'Link') return [{ type: 'link', url: url(props.href), children: props.text ? [text(props.text)] : children() }];
      if (name === 'Aside') {
        const label = props.type ?? 'note';
        const title = props.title ?? label[0].toUpperCase() + label.slice(1);
        const variant = { note: 'info', tip: 'info', cool: 'info', choose: 'info', caution: 'warning', danger: 'error' }[props.type ?? 'note'];
        if (!variant) throw new Error(`Unsupported Aside type: ${props.type}`);
        // InlineAlert is a block; an Aside inside a table cell or paragraph keeps its title as a bold label.
        if (node.type === 'mdxJsxTextElement') return [{ type: 'strong', children: [text(`${title}:`)] }, text(' '), ...children()];
        const content = [heading(title, 3), ...children()];
        const slots = content.map((child, index) => child.type === 'heading' ? 'heading' : child.type === 'code' ? 'code' : index ? `text${index}` : 'text');
        return [html(`<InlineAlert slots="${slots.join(', ')}" variant="${variant}" />`), ...content];
      }
      if (name === 'a') {
        if (props.href) return [{ type: 'link', url: url(props.href), children: children() }];
        if (!(props.id ?? props.name)) throw new Error('Anchor has no href, id or name');
        return children();
      }
      if (name === 'img') return [{ type: 'image', url: (options.image ?? url)(props.src), alt: props.alt ?? '' }];
      if (name === 'br') return [html('\\<br/>')];
      if (['strong', 'b', 'em', 'i', 'code'].includes(name)) {
        const content = children();
        return [name === 'code' ? { type: 'inlineCode', value: content.map(plain).join('') }
          : { type: ['strong', 'b'].includes(name) ? 'strong' : 'emphasis', children: content }];
      }
      if (['div', 'span', 'p'].includes(name)) return children();
      if (/^h[1-6]$/.test(name)) return [{ type: 'heading', depth: Number(name[1]), children: children().flatMap((child) => child.type === 'paragraph' ? child.children : [child]) }];
      if (options.component) return options.component({ node, name, props, children, transform, imports, url });
      throw new Error(`Manual conversion required for <${name}>`);
    }
    if (node.type === 'code' && /\b(title|del|ins)=/.test(node.meta ?? '')) return codeBlock(node);
    // Starlight omits heading badges from heading IDs; keep IDs stable by moving the badge text below the heading.
    const isBadge = (child) => child.type === 'mdxJsxTextElement' && child.name === 'Badge';
    if (node.type === 'heading' && node.children.some(isBadge)) {
      const labels = node.children.filter(isBadge).map((badge) => attributes(badge, resolve).text ?? plain(badge));
      const children = transform(node.children.filter((child) => !isBadge(child)));
      const last = children.at(-1);
      if (last?.type === 'text') last.value = last.value.trimEnd();
      return [{ ...node, children }, paragraph([{ type: 'emphasis', children: [text(labels.join(', '))] }])];
    }
    const result = { ...node };
    if (node.type === 'code' && !node.lang) result.lang = 'text';
    if (node.children) result.children = transform(node.children);
    if (['link', 'definition'].includes(node.type)) result.url = url(node.url);
    if (node.type === 'image') result.url = (options.image ?? url)(node.url);
    return [result];
  });
  const normalizeLists = (nodes, inList = false) => nodes.flatMap((node) => {
    if (inList && node.type === 'html' && /^<(InlineAlert|Tab) /.test(node.value)) return [];
    // The devsite cannot render blocks inside lists, so tab panels keep their content without the quote wrapper.
    if (inList && node.tabBody) return normalizeLists(node.children, true);
    if (node.children) node.children = normalizeLists(node.children, inList || node.type === 'listItem');
    return [node];
  });
  const content = wrapPhrasing(relocateNotes(normalizeLists(transform(tree.children))));
  // Match Starlight/GFM: rows take the header's width, so short rows are padded and extra cells are dropped.
  for (const table of content.flatMap(walk).filter((node) => node.type === 'table')) {
    const width = table.children[0].children.length;
    for (const row of table.children) {
      row.children.splice(width);
      while (row.children.length < width) row.children.push({ type: 'tableCell', children: [] });
    }
    table.align = Array.from({ length: width }, (_, index) => table.align?.[index] ?? null);
  }
  const frontmatter = Object.fromEntries(['title', 'description'].filter((key) => metadata[key] !== undefined).map((key) => [key, metadata[key]]));
  const body = [...(options.fragment ? [] : [heading(metadata.title, 1)]), ...content];
  return { metadata: frontmatter, tree: { type: 'root', children: body }, markdown: `---\n${YAML.stringify(frontmatter)}---\n\n${stringify(body)}` };
}
