import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMdx from 'remark-mdx';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import remarkDirective from 'remark-directive';
import YAML from 'yaml';

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMdx).use(remarkFrontmatter).use(remarkDirective);
const printer = unified().use(remarkGfm).use(remarkStringify, { bullet: '-', fences: true, listItemIndent: 'one', resourceLink: true });
export const parse = (source) => parser.parse(source);
export const stringify = (children) => printer.stringify({ type: 'root', children });
export const text = (value) => ({ type: 'text', value: String(value) });
export const paragraph = (children) => ({ type: 'paragraph', children });
export const heading = (value, depth = 2) => ({ type: 'heading', depth, children: [text(value)] });
export const html = (value) => ({ type: 'html', value });
export const plain = (node) => node.value ?? (node.children ?? []).map(plain).join('');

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
    if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
      if (/^\s*\/\*[\s\S]*\*\/\s*$/.test(node.value)) return [html(`<!--${node.value.trim().slice(2, -2)}-->`)];
      return [text(literal(node.data?.estree?.body?.[0]?.expression, resolve))];
    }
    if (node.type === 'containerDirective') {
      const variant = { note: 'info', tip: 'info', caution: 'warning', warning: 'warning', danger: 'error' }[node.name];
      if (!variant) throw new Error(`Unsupported directive: ${node.name}`);
      const content = [heading(node.name[0].toUpperCase() + node.name.slice(1), 3), ...transform(node.children)];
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
        const content = [heading(props.title ?? label[0].toUpperCase() + label.slice(1), 3), ...children()];
        const slots = content.map((child, index) => child.type === 'heading' ? 'heading' : child.type === 'code' ? 'code' : index ? `text${index}` : 'text');
        const variant = { note: 'info', tip: 'info', caution: 'warning', danger: 'error' }[props.type ?? 'note'];
        if (!variant) throw new Error(`Unsupported Aside type: ${props.type}`);
        return [html(`<InlineAlert slots="${slots.join(', ')}" variant="${variant}" />`), ...content];
      }
      if (name === 'a') {
        if (props.href) return [{ type: 'link', url: url(props.href), children: children() }];
        const anchor = props.id ?? props.name;
        if (!anchor) throw new Error('Anchor has no href, id or name');
        return [html(`<a id="${String(anchor).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}"></a>`), ...children()];
      }
      if (name === 'img') return [{ type: 'image', url: (options.image ?? url)(props.src), alt: props.alt ?? '' }];
      if (name === 'br') return [html('\\<br/>')];
      if (['strong', 'b', 'em', 'i', 'code'].includes(name)) {
        const content = children();
        return [name === 'code' ? { type: 'inlineCode', value: content.map(plain).join('') }
          : { type: ['strong', 'b'].includes(name) ? 'strong' : 'emphasis', children: content }];
      }
      if (['div', 'span', 'p'].includes(name)) return children();
      if (options.component) return options.component({ node, name, props, children, transform, imports, url });
      throw new Error(`Manual conversion required for <${name}>`);
    }
    const result = { ...node };
    if (node.children) result.children = transform(node.children);
    if (['link', 'definition'].includes(node.type)) result.url = url(node.url);
    if (node.type === 'image') result.url = (options.image ?? url)(node.url);
    return [result];
  });
  const normalizeLists = (nodes, inList = false) => nodes.flatMap((node) => {
    if (inList && node.type === 'html' && node.value.startsWith('<InlineAlert ')) return [];
    if (node.children) node.children = normalizeLists(node.children, inList || node.type === 'listItem');
    return [node];
  });
  const content = normalizeLists(transform(tree.children));
  const frontmatter = Object.fromEntries(['title', 'description'].filter((key) => metadata[key] !== undefined).map((key) => [key, metadata[key]]));
  const body = [...(options.fragment ? [] : [heading(metadata.title, 1)]), ...content];
  return { metadata: frontmatter, tree: { type: 'root', children: body }, markdown: `---\n${YAML.stringify(frontmatter)}---\n\n${stringify(body)}` };
}