# Conversion rules and review gates

Prepared for COMDOX-2004 review. No Jira description has been changed.

## Implemented mappings

| Source | Devsite output |
| --- | --- |
| Frontmatter | Keep title/description; add H1; remove Starlight-only fields. |
| Imports/static exports | Resolve known literals without executing source MDX; remove declarations. |
| Link/ExternalLink | Markdown links; migrated targets use relative `.md` paths. |
| TableWrapper/HTML tables | Markdown tables; retain header-only authoring tables. Every row takes the header row's width, as on ExL: short rows are padded and extra cells are dropped. Nested HTML tables fail closed. |
| Steps | Ordered lists. |
| Aside/directive | InlineAlert with title and content slots. A directive label (`:::tip[Title]`) becomes the title. Custom `cool` and `choose` types map to `info`; other custom types fail closed. Inside lists, retain the title/content without a nested block. Inside a table cell or paragraph, the title becomes a bold label before the content. |
| Tabs/TabItem | Tab with one grouped content slot per label. Mixed prose/code uses the existing card-panels variant. Tabs that contain tables become stacked sections, each headed by its tab label. Inside lists, tabs keep their labels and content without the Tab block. |
| Card/CardGrid/LinkCard | Headings, content, and link lists. `<code>` in a LinkCard description becomes inline code; other HTML fails closed. |
| Tasks/Task/TaskSection/Callouts/Checklist | Retain content and list structure; remove decorative wrappers. |
| HTML figure | Retain the image; remove the screenshot styling wrapper. |
| Options/Option/OptionsTable | Headings/content or data-driven Markdown table. |
| ColorTokenList | Token/value table; preserve literal values. |
| Diagram | Static image and caption, or Mermaid PNG plus `.mmd` source. A Mermaid PNG that already exists for the same source is reused, because renders are not byte-identical. |
| ComponentPreview | Copied image with required descriptive alt text. |
| IconGallery | Icon PNGs and names; retain SVG originals. |
| Term/Badge | Plain text; omit tooltip definitions and decoration. A badge in a heading moves to an italic line below the heading, so the heading ID matches Starlight's. A badge on its own line becomes an italic paragraph. |
| Code/CodeInclude/CodeImport/CodeExample | Fenced code resolved from literal text or raw imports. |
| Code fence metadata | `title` becomes a bold file name above the block. `del` markers become a `diff` block (`-` deleted, `+` inserted); `ins`-only markers become `lang-data-line` highlighting. Invalid line ranges fail closed. Fences without a language get `text`. |
| Text braces | `{` in text is escaped as `\{`, as the devsite linter requires. |
| FileTree | Retain the existing fenced tree content. |
| MDX partial | Inline recursively; reject import cycles. |
| IFrame | Preserve the current ExL Storybook URL pending the S0 hosting decision. HTML `<iframe>` video embeds keep their `https` source. |
| HTML headings and `setBasePath()` | `<h1>`–`<h6>` become Markdown headings; `setBasePath("/path/")` links are rewritten from the root-relative path. |
| MDX comments | Markdown comments (`[//]: # "..."`). Inline comments follow their list, paragraph, table, or custom-block slot group, labeled with the entry's bold lead-in or first six words. |
| Named anchors | Removed. Links to migrated pages map a removed anchor to the following heading's `github-slugger` ID, or to the enclosing section heading when no heading follows; links to an anchor before any heading fail closed. Starlight's `#_top` becomes a link to the page itself. |
| Hand-written devsite pages | The converter refuses to overwrite them. `--adopt <devsite path>` replaces one explicitly and keeps its devsite-only frontmatter, such as `projectBlocks`, in the manifest for later refreshes. |

Coverage is selected from actual imported JSX nodes, not component names inside
fenced examples. The representative set contains 24 pages covering 28 component
types, a Mermaid variant, a tier-0 baseline, and the How-tos index.

## Decisions required before acceptance

- **Devsite lint policy:** Resolved for COMDOX-2015 on 2026-12-09. Comments
  and named anchors use the mappings above, matching the devsite authoring
  rules; lint settings are unchanged. Old Experience League fragments for
  removed anchors land at the top of the redirected page.
- **Existing prototypes:** The devsite checkout already contains unfinished
  pages with unresolved internal links, imports, and missing metadata. Full
  repository lint/link checks include those pages. They were not rewritten.
- **Storybook:** The permanent host remains an S0 dependency. Existing ExL
  embeds are not a permanent migration solution.
- **Redirect cutover:** The generated 811-route map is a review artifact,
  not deployed configuration. Production 301 verification belongs after the
  ExL owner applies it.
- **Visual review:** Text parity and asset hashes do not validate screenshots,
  Mermaid label placement, tab behavior, or custom-block rendering.
  The local review below identifies additional renderer issues; it is not an
  acceptance pass.

## Local validation on 2026-12-07

| Check | Result |
| --- | --- |
| Converter tests | 17 passed, including the multi-block tab regression. |
| Manifest integrity and live text parity | Both passed for all 24 samples. |
| Target lint | 104 errors: 20 in generated pages, 84 in existing prototypes. |
| Target links | 41 existing-prototype errors; none in generated pages. |
| Browser review | Attempted all 24 routes at desktop and mobile sizes. 23 routes loaded; the launch checklist failed on HTML-comment parsing. |
| Raster inspection | Checked 70 unique raster assets. The uniform divider strip is intentional; the other assets contain nonuniform pixels. |

The browser review exposed a tab-slot defect: the renderer consumed separate
paragraphs and code fences as different slots. The converter now groups each
body, and all three LLM-file tabs retain their prose and code when selected at
both viewport sizes. Renderer styling still needs review before acceptance.

The local preview's navigation endpoint also fails with an HTML-comment parsing
error, and the sidenav is unavailable. Named HTML anchors become unsupported blocks.
Mobile callouts, tables, code, and rich-content tabs have sizing problems. The
Storybook sample displays *No Preview*. These findings require the existing
policy/hosting decisions or renderer-owner work; this change does not weaken
lint, remove source comments/anchors, or modify the preview runtime.

## Proposed epic update

Add the implemented mappings above to COMDOX-2004 after review. Explicitly record
the nested-callout fallback, `.md` link requirement, HTML-comment/anchor lint
conflict, and temporary Storybook host. Keep each migration group blocked until
the agreed lint/link gates and renderer review pass. Do not mark the story done
solely because automated text parity passes.
