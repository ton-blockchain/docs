/*─────────────────────────────────────────────────────────────────────────────╗
│                                  IMPORTANT:                                  │
│  Run this script from the root of the docs, not from the scripts directory!  │
╞══════════════════════════════════════════════════════════════════════════════╡
│  Check filenames in content/, public/, scripts/, snippets/, and src/.        │
│                                                                              │
│  Pass --write to fix unambiguous violations.                                 │
╚─────────────────────────────────────────────────────────────────────────────*/

// Node.js
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { posix as path } from 'node:path';

// Common utils
import {
  composeErrorList,
  composeSuccess,
  getConfig,
  getContentRoute,
  getIgnoredPaths,
  getRedirects,
  getRepoFiles,
  writeConfig,
} from './common.mjs';

const roots = ['content/', 'public/', 'scripts/', 'snippets/', 'src/'];
const moduleExtension = /\.[cm]?[jt]sx?$/;
const markdownExtension = /\.mdx?$/i;
const moduleCandidates = ['.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.ts', '.tsx', '.json'];
const textExtensions = new Set([
  ...moduleCandidates,
  '.md',
  '.mdx',
  '.jsonc',
  '.yaml',
  '.yml',
  '.css',
  '.html',
  '.svg',
  '.txt',
  '.py',
  '.sh',
]);

/** @param file {string} */
const inScope = (file) =>
  roots.some((root) => file.startsWith(root)) && !file.startsWith('public/.well-known/');

/** @param file {string} */
const isContentPage = (file) => file.startsWith('content/') && markdownExtension.test(file);

/** @param file {string} */
const isIndex = (file) => /(?:^|\/)index\.mdx?$/i.test(file) && file !== 'content/index.mdx';

/** @param file {string} */
const validFilename = (file) => {
  const name = path.basename(file).replace(/\.tmLanguage\.json$/, '.json');
  return !isIndex(file) && name.split('.').every((part) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part));
};

/** @param file {string} */
const renameTarget = (file) => {
  if (isIndex(file)) {
    return file.replace(/index\.(mdx?)$/i, (_, ext) => 'overview.' + ext.toLowerCase());
  }
  const name = path.basename(file);
  if (/[^a-zA-Z0-9._\s-]/.test(name) || name.startsWith('.')) return null;
  const normalized = name.split('.').map((part) => {
    if (part === 'tmLanguage' && name.endsWith('.tmLanguage.json')) return part;
    return part
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .replace(/[_\s-]+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase();
  });
  const target = path.join(path.dirname(file), normalized.join('.'));
  return validFilename(target) ? target : null;
};

/** Match a complete reference, leaving its query string or fragment intact. */
const referencePattern = (from, to, bare = false) => {
  const prefix = bare ? `(\\]\\(\\s*|url\\(\\s*["']?)` : `(^|[\\s"'\\x60(=\\[])`;
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${prefix}${escaped}(?=$|[\\s"'\\x60)\\]?#])`, 'gm');
  return { from, to, pattern };
};

/** Paths and imports whose spelling is independent of the referring file. */
const fixedReferences = (file, target, files) => {
  const pairs = new Map([
    [file, target],
    ['/' + file, '/' + target],
    ['./' + file, './' + target],
  ]);
  if (file.startsWith('public/')) {
    pairs.set(file.slice('public'.length), target.slice('public'.length));
  }
  if (/^(?:src|public|snippets)\//.test(file)) {
    const from = '@/' + file.replace(/^src\//, '');
    const to = '@/' + target.replace(/^src\//, '');
    pairs.set(from, to);
    if (moduleExtension.test(file))
      pairs.set(from.replace(/\.[^.]+$/, ''), to.replace(/\.[^.]+$/, ''));
  }
  if (isContentPage(file)) {
    pairs.set(getContentRoute(file, files), getContentRoute(target, files));
    pairs.set(
      file.slice('content'.length).replace(markdownExtension, ''),
      target.slice('content'.length).replace(markdownExtension, ''),
    );
  }
  return Array.from(pairs, ([from, to]) => referencePattern(from, to));
};

/** Bare relative paths match only in Markdown links and CSS URLs. */
const relativeReferences = (dir, file, target) => {
  const relativePath = (name) => {
    const relative = path.relative(dir, name);
    return relative.startsWith('.') ? relative : './' + relative;
  };
  const from = relativePath(file);
  const to = relativePath(target);
  const patterns = [referencePattern(from, to)];
  if (from.startsWith('./') && to.startsWith('./')) {
    patterns.push(referencePattern(from.slice(2), to.slice(2), true));
  }
  if (moduleExtension.test(file) || isContentPage(file)) {
    patterns.push(referencePattern(from.replace(/\.[^.]+$/, ''), to.replace(/\.[^.]+$/, '')));
  }
  return patterns;
};

/**
 * Collect all edits before renaming. A null result means a reference cannot be updated safely.
 * @param file {string}
 * @param target {string}
 * @param contents {Map<string, string>}
 * @param files {ReadonlySet<string>}
 */
const getReferenceEdits = (file, target, contents, files) => {
  const replacements = new Map();
  const isPage = isContentPage(file);
  const fixed = fixedReferences(file, target, files);
  const byDirectory = new Map();
  for (const [ref, text] of contents) {
    if (ref === 'vercel.json' && isPage) continue;
    const dir = path.dirname(ref);
    if (!byDirectory.has(dir)) {
      const patterns = fixed.concat(relativeReferences(dir, file, target));
      byDirectory.set(
        dir,
        patterns.sort((a, b) => b.from.length - a.from.length),
      );
    }
    let updated = text;
    for (const { pattern, to } of byDirectory.get(dir)) {
      updated = updated.replace(pattern, (_, prefix) => prefix + to);
    }
    if (isPage && ref === path.join(path.dirname(file), 'meta.json')) {
      try {
        const meta = JSON.parse(updated);
        const oldName = path.parse(file).name;
        const newName = path.parse(target).name;
        if (Array.isArray(meta.pages) && meta.pages.includes(oldName)) {
          meta.pages = meta.pages.map((item) => (item === oldName ? newName : item));
          updated = JSON.stringify(meta, null, 2) + (text.endsWith('\n') ? '\n' : '');
        }
      } catch {
        return null;
      }
    }
    if (updated === text) continue;
    if (ref === file || !inScope(ref) || /\.(?:test|spec)\.[^.]+$/.test(ref)) {
      return null;
    }
    replacements.set(ref, updated);
  }
  return replacements;
};

/**
 * Build redirects for a page rename only if every other page keeps its route.
 * @param file {string}
 * @param target {string}
 * @param files {ReadonlySet<string>}
 */
const getRenamedConfig = (file, target, files) => {
  const config = getConfig();
  const oldRoute = getContentRoute(file, files);
  const newRoute = getContentRoute(target, files);
  const redirects = getRedirects(config);
  if (
    oldRoute === '/' ||
    /\s/.test(oldRoute) ||
    redirects.some(({ source }) => source === oldRoute || source === newRoute)
  )
    return null;

  const renamedFiles = new Set(files);
  renamedFiles.delete(file);
  renamedFiles.add(target);
  for (const other of files) {
    if (other === file) continue;
    const route = getContentRoute(other, files);
    if (route === newRoute || route !== getContentRoute(other, renamedFiles)) return null;
  }

  return {
    ...config,
    redirects: [
      ...redirects.map((redirect) => {
        const match = redirect.destination.match(/^([^?#]*)([?#].*)?$/);
        return match?.[1] === oldRoute
          ? { ...redirect, destination: newRoute + (match[2] ?? '') }
          : redirect;
      }),
      { source: oldRoute, destination: newRoute, permanent: true },
    ],
  };
};

/** @param files {string[]} */
const invalidFilenames = (files) =>
  files.filter((file) => inScope(file) && !validFilename(file)).sort();

/**
 * @param violations {string[]}
 * @param allFiles {string[]}
 */
const fixFilenames = (violations, allFiles) => {
  const pages = new Set(allFiles.filter(isContentPage));
  const targets = new Map();
  for (const file of violations) {
    const target = renameTarget(file);
    if (!target) continue;
    // Multiple sources for one target make the rename ambiguous.
    targets.set(target, targets.has(target) ? null : file);
  }
  let contents;
  const ignoredPages = getIgnoredPaths([...targets.keys()].filter(isContentPage));
  for (const [target, file] of targets) {
    if (!file || existsSync(target)) continue;
    if (file.startsWith('content/') && /(?:^|\/)\([^/]+\)\//.test(file)) continue;

    if (moduleExtension.test(target)) {
      const bases = [file, target].map((name) => name.replace(/\.[^.]+$/, ''));
      if (
        bases.some(
          (base) =>
            existsSync(base) ||
            moduleCandidates.some((ext) => base + ext !== file && existsSync(base + ext)),
        )
      )
        continue;
    }
    const isPage = isContentPage(file);
    if (isPage && existsSync(target.endsWith('.mdx') ? target.slice(0, -1) : target + 'x'))
      continue;
    contents ??= new Map(
      allFiles
        .filter((file) => textExtensions.has(path.extname(file)))
        .map((file) => [file, readFileSync(file, 'utf8')]),
    );
    const replacements = getReferenceEdits(file, target, contents, pages);
    if (!replacements) continue;
    let nextConfig;
    if (isPage) {
      nextConfig = getRenamedConfig(file, target, pages);
      if (!nextConfig) continue;
    }
    renameSync(file, target);
    for (const [ref, updated] of replacements) {
      writeFileSync(ref, updated);
      contents.set(ref, updated);
    }
    if (contents.has(file)) {
      contents.set(target, contents.get(file));
      contents.delete(file);
    }
    if (nextConfig) writeConfig(nextConfig);
    pages.delete(file);
    if (isContentPage(target) && !ignoredPages.has(target)) pages.add(target);
    console.log(`${file} → ${target}`);
  }
};

const main = () => {
  const files = getRepoFiles();
  let violations = invalidFilenames(files);
  if (violations.length && process.argv.includes('--write')) {
    fixFilenames(violations, files);
    violations = invalidFilenames(getRepoFiles());
  }
  if (violations.length) {
    console.log(
      composeErrorList(
        'Invalid filenames:',
        violations,
        'Use kebab-case filenames and avoid Markdown index files.',
      ),
    );
    process.exitCode = 1;
  } else {
    console.log(composeSuccess('All filenames are valid.'));
  }
};

main();
