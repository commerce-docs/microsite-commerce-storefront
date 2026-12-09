# Devsite migration tooling

COMDOX-2010 prepares reviewable conversions from this repository's `release`
branch to the AdobeDocs/commerce-storefront repository. It does not commit,
push, deploy redirects, or update Jira.

## Prepare

Use the repository's Node and pnpm versions. The migration parsers have their
own `package.json` and lockfile, so they stay out of the docs site's
dependencies. The tooling still uses the site's sidebar, redirects, Playwright,
Sharp, and Mermaid, so install both dependency sets, then the diagram
renderer's browser:

```bash
pnpm install --frozen-lockfile
pnpm --dir scripts/devsite-migration install --frozen-lockfile
pnpm exec playwright install chromium
node scripts/devsite-migration/inventory.mjs
node --test scripts/devsite-migration/migration.test.mjs
```

The inventory contains 624 pages, including 612 sidebar pages, in 49 groups.
It preserves the agreed group IDs. Regenerate it when `release` changes.
Full source commit SHAs come from `release`, not the working branch.

## Convert

Work on a review branch in both repositories. Run these commands from this
repository. Adjust `--target` to the devsite checkout.

```bash
node scripts/devsite-migration/migrate.mjs convert --target ../commerce-storefront --samples --page how-tos/index.mdx --dry-run
node scripts/devsite-migration/migrate.mjs convert --target ../commerce-storefront --samples --page how-tos/index.mdx
node scripts/devsite-migration/migrate.mjs convert --target ../commerce-storefront --group S3.0 --components --dry-run
node scripts/devsite-migration/migrate.mjs config --target ../commerce-storefront
node scripts/devsite-migration/migrate.mjs redirects
```

- **Scope:** Use `--group` for one agreed migration group or repeat `--page`
  with inventory file paths. Remove `--dry-run` only after reviewing the plan.
- **Components:** Tier 1/2 pages require `--components` or `--samples`.
  Unknown components and dynamic expressions stop conversion.
- **Safety:** Nonempty, unowned pages and edited generated pages are not
  overwritten. Conversion errors stop the batch before writes. Filesystem
  failures during writes still require inspection; writes are not transactional.
- **Links:** Previously migrated pages are refreshed when another group is
  converted. Migrated destinations use relative `.md` links; other destinations
  stay on ExL. Navigation uses local paths only for migrated pages.
- **Tracking:** `migration/manifest.json` records page, devsite path, source
  SHA, source/output hashes, and asset hashes outside `src/pages/`.
  `migration/samples.json` records actual rendered-component coverage.
- **Assets:** Images have content-addressed filenames. SVGs become PNGs while
  retaining originals. Mermaid diagrams export PNG and editable `.mmd` files.
  Image pixels still need visual review.

The sample command includes the real How-tos index. Delete the old empty
`src/pages/how-to/index.md` only after confirming it contains no user content.
Do not replace unrelated devsite prototype pages.

## Check

```bash
node scripts/devsite-migration/check.mjs --target ../commerce-storefront --output ../commerce-storefront/migration/integrity.json
node scripts/devsite-migration/check.mjs --target ../commerce-storefront --live --output ../commerce-storefront/migration/parity.json
npm --prefix ../commerce-storefront run lint
npm --prefix ../commerce-storefront run link:checkAllLinks
pnpm build:prod-fast
```

Local checks verify manifest hashes, assets, navigation, and migrated links.
Live parity compares normalized article tokens, including code text, at 99.5%
coverage in both directions. It excludes tooltips, image metadata, navigation,
and renderer decoration. This heuristic does not prove code equivalence, text
order, accessibility, or visual parity. Review diagrams, tabs, and callouts in
the devsite renderer before accepting a group.

`redirects.csv` contains exactly 612 current and 199 legacy routes. Three
explicit retired-destination aliases in `legacy-targets.json` flatten old
chains; they do not add source routes. Have the ExL owner review the map.
After the owner deploys it, run:

```bash
node scripts/devsite-migration/check.mjs --redirects scripts/devsite-migration/redirects.csv --output ../commerce-storefront/migration/redirect-check.json
```

This check requires an exact single-hop 301 and a successful final destination.
It is expected to fail before cutover. Never run `npm run buildRedirections`.

See [conversion-rules.md](conversion-rules.md) for mappings and unresolved gates.
