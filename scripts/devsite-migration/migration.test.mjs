import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorTargets, convert } from './convert.mjs';
import { destinationUrl, exl, navigation, redirectMap, urlRewriter } from './routes.mjs';
import { anchorHash, convertPage, devsiteFrontmatter, inventory, legacy, prepareImages, within } from './migrate.mjs';
import { generateSidebar } from '../../astro.sidebar.mjs';
import { generateRedirects } from '../../astro.redirects.mjs';
import { checkRedirect, liveText, markdownText, parity } from './check.mjs';

const document = (body) => `---\ntitle: Sample\ndescription: A sample page.\nslug: ignored\nsidebar:\n  order: 2\n---\n\n${body}`;

test('tier-0 conversion preserves content, code, nested components and metadata', () => {
  const result = convert(document(`import { Aside, Steps } from '@astrojs/starlight/components';
import Link from './Link.astro';
import TableWrapper from './TableWrapper.astro';

<Aside type="caution">
Keep this message.

<Link href="https://example.com" text="Example" />
</Aside>

<Steps>
1. First action.
2. Second action.
</Steps>

<TableWrapper>
| Name | Value |
| --- | --- |
| Key | Value |
</TableWrapper>

{/* Keep this comment. */}

\`\`\`jsx
<Link href="unchanged" />
\`\`\``));
  assert.deepEqual(result.metadata, { title: 'Sample', description: 'A sample page.' });
  assert.match(result.markdown, /# Sample/);
  assert.match(result.markdown, /<InlineAlert slots="heading, text1, text2" variant="warning" \/>/);
  assert.match(result.markdown, /\[Example\]\(https:\/\/example.com\)/);
  assert.match(result.markdown, /\[\/\/\]: # "Keep this comment\."/);
  assert.doesNotMatch(result.markdown, /<!--/);
  assert.match(result.markdown, /```jsx\n<Link href="unchanged" \/>\n```/);
  assert.doesNotMatch(result.markdown, /slug:|sidebar:|import \{/);
});

test('link and image rewrites are structural and do not touch fenced examples', () => {
  const result = convert(document('[Page](/old/#heading)\n\n![Image](/images/example.png)\n\n```text\n[Page](/old/)\n```'), {
    rewriteUrl: (value) => value.replace('/old/', '/new/'), image: () => './images/example.png',
  });
  assert.match(result.markdown, /\[Page\]\(\/new\/#heading\)/);
  assert.match(result.markdown, /!\[Image\]\(\.\/images\/example.png\)/);
  assert.match(result.markdown, /```text\n\[Page\]\(\/old\/\)/);
});

test('unknown components, dynamic props and executable expressions fail closed', () => {
  for (const body of ['<Unknown />', '<Link href={process.env.SECRET} />', '{runCode()}']) {
    assert.throws(() => convert(document(body)), /Manual conversion required/);
  }
  assert.match(convert(document('<Aside type="cool" title="In short">\nKeep this summary.\n</Aside>')).markdown, /variant="info" \/>\n\n### In short/);
  assert.throws(() => convert(document('<Aside type="wip">\nDraft.\n</Aside>')), /Unsupported Aside type: wip/);
});

test('static raw imports, templates, exported data and directives convert without execution', () => {
  const result = convert(document('import code from "./example.js?raw";\n\nexport const values = ["one", "two"];\n\n:::tip\nKeep this tip.\n:::\n\n<Code code={code} />'), {
    resolveImport: () => 'const example = true;',
    component: ({ props }) => [{ type: 'code', lang: 'javascript', value: props.code }],
  });
  assert.match(result.markdown, /variant="info"/);
  assert.match(result.markdown, /const example = true;/);
});

test('Tabs retain each multi-block body as one content slot', () => {
  const allRows = inventory();
  const row = allRows.find((entry) => entry.file === 'ai/static-text-files.mdx');
  const result = convertPage(row, allRows, new Set([row.file]));
  const nodes = result.tree.children;
  const marker = nodes.findIndex((node) => node.type === 'html' && node.value.startsWith('<Tab '));
  assert.ok(marker >= 0);
  assert.match(nodes[marker].value, /variant="card-panels"/);
  const count = Number(nodes[marker].value.match(/repeat="(\d+)"/)[1]);
  for (let index = 0; index < count; index += 1) {
    assert.equal(nodes[marker + index * 2 + 1].type, 'heading');
    assert.equal(nodes[marker + index * 2 + 2].type, 'blockquote');
    assert.ok(nodes[marker + index * 2 + 2].children.length > 0);
  }
});

const rows = [
  { file: 'setup/index.mdx', url: '/setup/', devsite: 'developers/getting-started/index.md', sidebar: 'Getting started > Overview', topic: 'Developers' },
  { file: 'setup/next.mdx', url: '/setup/next/', devsite: 'developers/getting-started/next.md', sidebar: 'Getting started > Next', topic: 'Developers' },
];

test('redirect map flattens legacy chains and preserves fragments', () => {
  const result = redirectMap(rows, { '/old': '/middle#details', '/middle': '/setup/next' });
  assert.equal(result.length, 4);
  assert.equal(result.find((entry) => entry.from === `${exl}/old/`).to, 'https://developer.adobe.com/commerce/storefront/developers/getting-started/next#details');
  assert.throws(() => redirectMap(rows, { '/old': '/middle', '/middle': '/old' }), /cycle/);
  assert.throws(() => redirectMap(rows, { '/old': '/missing' }), /no final page/);
  assert.equal(redirectMap([], { '/superstar': '/' })[0].to, 'https://developer.adobe.com/commerce/storefront/');
  assert.equal(destinationUrl(rows[0].devsite), 'https://developer.adobe.com/commerce/storefront/developers/getting-started/');
  assert.equal(destinationUrl(rows[1].devsite), 'https://developer.adobe.com/commerce/storefront/developers/getting-started/next');
  assert.equal(destinationUrl('index.md'), 'https://developer.adobe.com/commerce/storefront/');
});

test('only migrated links move to devsite, including relative source paths', () => {
  const rewrite = urlRewriter(rows, new Set([rows[1].file]), rows[0], { '/old': '/setup/next' });
  assert.equal(rewrite('/setup/'), `${exl}/setup/`);
  assert.equal(rewrite('./next.mdx?q=1#heading'), './next.md?q=1#heading');
  assert.equal(rewrite('/old'), './next.md');
  assert.equal(rewrite('/en/tools/commerce-storefront/setup/next/'), './next.md');
  assert.equal(rewrite('#local'), '#local');
  assert.equal(rewrite('https://example.com/'), 'https://example.com/');
});

test('navigation uses real Markdown paths, overview parents, headers, and ExL fallbacks', () => {
  const topics = [{ label: 'Developers', link: '/setup/', items: [{ label: 'Getting started', items: [{ label: 'Overview', link: '/setup/' }, { label: 'Next', link: '/setup/next/' }] }, { label: 'More', items: [{ label: 'Next', link: '/setup/next/' }] }] }];
  const result = navigation(topics, rows, new Set([rows[0].file]));
  assert.match(result, /\[Getting started\]\(developers\/getting-started\/index.md\)/);
  assert.match(result, /- More\n/);
  assert.match(result, /\[Next\]\(https:\/\/experienceleague/);
  assert.doesNotMatch(result, /\[Overview\]/);
});

test('real component samples convert data-driven options and static previews', () => {
  const options = { file: 'dropins/product-details/containers/product-description.mdx', devsite: 'api-reference/dropins/product-details/product-description.md', url: '/dropins/product-details/containers/product-description/' };
  const preview = { file: 'sdk/components/divider.mdx', devsite: 'api-reference/sdk/components/divider.md', url: '/sdk/components/divider/' };
  assert.match(convertPage(options, [options], new Set()).markdown, /scope\s+\| string/);
  const result = convertPage(preview, [preview], new Set());
  assert.equal(result.assets.size, 1);
  assert.match(result.markdown, /!\[The SDK Divider/);
  assert.throws(() => within(process.cwd(), '../outside.md'), /escapes root/);
  const figures = { file: 'dropins-b2b/company-management/company-address-book.mdx', devsite: 'api-reference/dropins-b2b/company-management/company-address-book.md', url: '/dropins-b2b/company-management/company-address-book/' };
  const screenshots = convertPage(figures, [figures], new Set());
  assert.equal(screenshots.markdown.match(/!\[(Company Addresses branch|Admin toggles|Address Book Configuration)/g).length, 4);
  assert.doesNotMatch(screenshots.markdown, /<\/?figure|--shot-h/);
});

test('HTML table column spans keep every value column', () => {
  const row = { file: 'merchants/blocks/block-tables.mdx', devsite: 'authors/authoring/block-tables.md', url: '/merchants/blocks/block-tables/' };
  const walk = (node) => [node, ...(node.children ?? []).flatMap(walk)];
  const tables = walk(convertPage(row, [row], new Set()).tree).filter((node) => node.type === 'table');
  const table = tables.find((node) => walk(node).some((child) => child.value === 'Enable Item Quantity Update'));
  assert.equal(table.children[0].children.length, 2);
  assert.ok(tables.every((entry) => entry.children.every((tableRow) => tableRow.children.length === entry.children[0].children.length)));
});

test('parity catches missing prose and code without depending on markup or whitespace', () => {
  const markup = '<main><h1>Sample</h1><div class="sl-markdown-content"><p>Keep this <code>value</code><span role="tooltip">Tooltip definition</span>.</p><pre><code>const item = true;</code></pre><img alt="Diagram"/><button>Copy</button></div></main>';
  const markdown = document('# Sample\n\nKeep this `value`.\n\n```javascript\nconst item = true;\n```\n\n![Diagram](./image.png)');
  assert.equal(parity(liveText(markup), markdownText(markdown)).pass, true);
  assert.equal(parity(liveText(markup), 'Sample Keep this value Diagram').pass, false);
  assert.throws(() => liveText('<html>Sign in</html>'), /no Starlight/);
  assert.match(markdownText('# Title\n\n<https://example.com/>\n\n<!-- comment -->'), /https:\/\/example.com/);
  assert.doesNotMatch(markdownText('| A |\n| --- |\n| One\\<br/>Two |'), /br/);
  assert.match(markdownText('Use `<br/>` here.'), /<br\/>/);
});

test('redirect checker requires an exact single-hop 301 and a successful destination', async () => {
  const entry = { from: `${exl}/old/`, to: 'https://developer.adobe.com/commerce/storefront/new/' };
  const request = async (url) => new Response(null, url === entry.from ? { status: 301, headers: { location: entry.to } } : { status: 200 });
  assert.equal((await checkRedirect(entry, request)).pass, true);
  assert.equal((await checkRedirect(entry, async () => new Response(null, { status: 302, headers: { location: entry.to } }))).pass, false);
  assert.equal((await checkRedirect(entry, async () => new Response(null, { status: 301, headers: { location: '/intermediate/' } }))).pass, false);
});

test('SVG diagrams become PNG images and retain their original source asset', async () => {
  const row = { file: 'dropins/container-slots.mdx', devsite: 'developers/dropins/slots.md', url: '/dropins/all/slots/' };
  const result = await prepareImages(convertPage(row, [row], new Set()), row);
  assert.ok([...result.assets.keys()].some((file) => file.endsWith('.svg')));
  assert.ok([...result.assets.keys()].some((file) => file.endsWith('.png')));
  assert.doesNotMatch(result.markdown, /!\[[^\]]*\]\([^)]*\.svg\)/);
});

test('real inventory produces 811 redirects and navigation with unlabeled auto-generated groups', () => {
  const rows = inventory();
  assert.equal(redirectMap(rows, generateRedirects(''), legacy).length, 811);
  const config = navigation(generateSidebar(), rows, new Set());
  assert.match(config, /troubleshooting/);
  assert.doesNotMatch(config, /undefined/);
});

test('named anchors are removed and mapped to the following heading id', () => {
  const result = convert(document('<a id="configuration"></a>\n\n## Configuration'));
  assert.doesNotMatch(result.markdown, /<a |\[\]\(\)/);
  assert.match(result.markdown, /## Configuration/);
  const targets = anchorTargets(document('<a id="legacy-id"></a>\n\n## Sample\n\n| Suite |\n| --- |\n| <a id="row-id"></a>October |'));
  assert.equal(targets.get('legacy-id'), 'sample-1');
  assert.equal(targets.get('row-id'), 'sample-1');
  assert.equal(anchorTargets(document('<a id="top"></a>\n\nIntro only.')).get('top'), null);
  const rows = [{ file: 'a.mdx', url: '/a/', devsite: 'developers/a.md' }, { file: 'b.mdx', url: '/b/', devsite: 'developers/b.md' }];
  const rewrite = urlRewriter(rows, new Set(['a.mdx', 'b.mdx']), rows[0], {}, (file, hash) => (file === 'b.mdx' && hash === '#legacy-id' ? '#sample-1' : hash));
  assert.equal(rewrite('/b/#legacy-id'), './b.md#sample-1');
  assert.equal(anchorHash('reference/index.mdx', '#_top'), '');
});

test('inline comments follow their block, labeled by entry, and escape quotes', () => {
  assert.match(convert(document('Use 3:1 contrast at 10:30.')).markdown, /Use 3:1 contrast at 10:30\./);
  assert.throws(() => convert(document('See :badge[New] here.')), /Cannot handle unknown node|Manual conversion/);
  const result = convert(document('- **Focus**: Controls regain focus{/* ([#1](https://example.com/1)) */}.\n- Entry with "quotes" and more words here {/* see "x" */}.\n\n<Aside>\nAlert text{/* alert note */}.\n</Aside>\n\nAfter.'));
  assert.ok(result.markdown.includes('- **Focus**: Controls regain focus.\n- Entry with "quotes" and more words here.\n\n[//]: # "Focus: ([#1](https://example.com/1))"\n\n[//]: # "Entry with \\"quotes\\" and more words...: see \\"x\\""'), result.markdown);
  assert.ok(result.markdown.indexOf('Alert text.') < result.markdown.indexOf('[//]: # "Alert text: alert note"'));
  assert.ok(result.markdown.indexOf('[//]: # "Alert text: alert note"') < result.markdown.indexOf('After.'));
});

test('fence titles become bold file names; del/ins markers become diffs or highlighted lines', () => {
  const result = convert(document("```css title=\"styles/styles.css\" del={2-2} ins={3}\n.a {\n  color: red;\n  color: blue;\n\n}\n```\n\n```js showLineNumbers ins={'+':2}\nconst a = 1;\nconst b = 2;\n```"));
  assert.match(result.markdown, /\*\*styles\/styles\.css\*\*\n\n```diff\n \.a \{\n- {2}color: red;\n\+ {2}color: blue;\n\n \}\n```/);
  assert.match(result.markdown, /```js-data-line="2" showLineNumbers\n/);
  assert.throws(() => convert(document('```css del={x}\na\n```')), /Unsupported code line range/);
});

test('devsite text escapes braces, inline asides become labels, fences get a language, and heading badges keep IDs', () => {
  const result = convert(document("## Set up rewrite <Badge text=\"SaaS only\" />\n\nUse \\{ a: 1 } here.\n\n| Option | Description |\n| --- | --- |\n| `a` | Old. <Aside type=\"caution\" title=\"Deprecated\">Use `b`.</Aside> |\n\n```\nplain\n```"));
  assert.match(result.markdown, /## Set up rewrite\n\n\*SaaS only\*/);
  assert.match(result.markdown, /Use \\\{ a: 1 \} here\./);
  assert.match(result.markdown, /\| Old\. \*\*Deprecated:\*\* Use `b`\. \|/);
  assert.doesNotMatch(result.markdown, /InlineAlert/);
  assert.match(result.markdown, /```text\nplain\n```/);
});

test('adopted devsite pages keep only devsite-specific frontmatter', () => {
  assert.deepEqual(devsiteFrontmatter('---\ntitle: API Reference\ndescription: Docs.\n# hideOnThisPage: true\nprojectBlocks: blocks/project-blocks.js\n---\n\n# API Reference\n'), { projectBlocks: 'blocks/project-blocks.js' });
  assert.equal(devsiteFrontmatter('---\ntitle: Only\n---\n\nBody\n'), undefined);
});

test('video pages and tabs with tables convert from real S8 pages', () => {
  const video = { file: 'videos/multi-step-checkout.mdx', devsite: 'developers/videos/multi-step-checkout.md', url: '/videos/multi-step-checkout/' };
  const videoMarkdown = convertPage(video, [video], new Set()).markdown;
  assert.match(videoMarkdown, /## What you'll learn/);
  assert.match(videoMarkdown, /<iframe src="https:\/\/video\.tv\.adobe\.com\/v\/3442650\?learn=on"\/>/);
  assert.match(videoMarkdown, /\[text-based\]\(https:\/\/experienceleague\.adobe\.com\/en\/tools\/commerce-storefront\/how-tos\/multi-step\/\)/);
  const tabs = { file: 'launch/instrumentation.mdx', devsite: 'developers/launch/instrumentation.md', url: '/launch/instrumentation/' };
  const tabsMarkdown = convertPage(tabs, [tabs], new Set()).markdown;
  assert.match(tabsMarkdown, /### Adobe Commerce Optimizer/);
  assert.doesNotMatch(tabsMarkdown, /<Tab /);
  assert.match(tabsMarkdown, /\| `aep-ims-org-id`/);
});

test('standalone badges and stray inline nodes stay on their own lines', () => {
  const row = { file: 'commerce-backend/content-delivery-network.mdx', devsite: 'developers/configuration/content-delivery-network.md', url: '/setup/configuration/content-delivery-network/' };
  const markdown = convertPage(row, [row], new Set()).markdown;
  assert.match(markdown, /^# CDN configuration\n\nA CDN is/m);
  assert.match(markdown, /\n\*PaaS only\*\n/);
  assert.match(convert(document('Intro.\n\n{"Stray text"}\n\n## Next')).markdown, /\n\nStray text\n\n## Next/);
});

test('S8 pages keep same-page anchors, callout titles, table widths, list tabs, and card code', () => {
  const byFile = new Map(inventory().map((row) => [row.file, row]));
  const page = (file) => convertPage(byFile.get(file), [...byFile.values()], new Set([file])).markdown;
  const configuration = page('commerce-backend/commerce-configuration.mdx');
  assert.doesNotMatch(configuration, /\]\(#(adobe-commerce-optimizer-flag|merchandising-services-with-ccdm-context)\)/);
  assert.match(configuration, /\]\(#additional-configuration-options\)/);
  assert.match(page('commerce-backend/data-export-validation.mdx'), /### Self-service data export validation/);
  assert.match(page('blocks/customize-blocks.mdx'), /\| Commerce Cart +\|\n\| -+ \|\n\| custom-option +\|\n/);
  assert.doesNotMatch(page('how-tos/enable-product-variation-updates-in-cart.mdx'), /Example of another common property/);
  assert.doesNotMatch(page('ai/dropins-ai-tools.mdx'), /<Tab /);
  assert.match(page('launch/performance.mdx'), /overusing `preload`/);
});

test('devsite output avoids autolinks and custom blocks nested inside steps', () => {
  const result = convert(document('https://example.com/\n\n1. Step.\n\n   <Aside type="caution">\n   Keep this message.\n   </Aside>'));
  assert.match(result.markdown, /\[https:\/\/example.com\/\]\(https:\/\/example.com\/\)/);
  assert.doesNotMatch(result.markdown, /<InlineAlert/);
  assert.match(result.markdown, /Caution/);
  assert.match(result.markdown, /Keep this message/);
});

test('header-only HTML block tables retain their nested MDX cell text', () => {
  const row = { file: 'merchants/blocks/seller-assisted-buying.mdx', devsite: 'authors/blocks/seller-assisted-buying.md', url: '/merchants/blocks/seller-assisted-buying/' };
  const result = convertPage(row, [row], new Set());
  assert.match(result.markdown, /\| commerce-seller-assisted-buying-settings\s*\|/);
  assert.match(result.markdown, /\| commerce-seller-assisted-buying-activity\s*\|/);
});

test('Mermaid exports a nonblank PNG and the matching editable source', async () => {
  const result = convert(document('```mermaid\nflowchart LR\n  Start --> Finish\n```'));
  result.assets = new Map();
  await prepareImages(result, { devsite: 'developers/example.md' });
  const source = [...result.assets].find(([file]) => file.endsWith('.mmd'));
  const image = [...result.assets].find(([file]) => file.endsWith('.png'));
  assert.match(source[1].toString(), /Start --> Finish/);
  assert.ok(image[1].length > 1000);
  assert.match(result.markdown, /!\[Sample diagram\]/);
  assert.doesNotMatch(result.markdown, /```mermaid/);
});
