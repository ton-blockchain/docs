/*─────────────────────────────────────────────────────────────────────────────╗
│                                  IMPORTANT:                                  │
│  Run this script from the root of the docs, not from the scripts directory!  │
╞══════════════════════════════════════════════════════════════════════════════╡
│  The script can check:                                                       │
│  1. Uniqueness of navigation paths                                           │
│  2. Existence of .mdx files on navigation paths                              │
│  3. Coverage of .mdx files by navigation structure in meta.json files        │
│                                                                              │
│  By default, it checks all, but to only check one specify `unique`,          │
│  `exist` or `coverage` as a command-line argument, respectively.             │
│                                                                              │
│  For example, this command will run the 1st check only:                      │
│  $ node scripts/check-navigation.mjs unique                                  │
╚─────────────────────────────────────────────────────────────────────────────*/

// Node.js
import { readFileSync } from 'node:fs';

// Fumadocs
import { flattenTree } from 'fumadocs-core/page-tree';
import { loader, PathUtils } from 'fumadocs-core/source';
import { metaSchema } from 'fumadocs-core/source/schema';
import { z } from 'zod';

// Common utils
import {
  composeSuccess,
  composeWarningList,
  composeErrorList,
  getContentFiles,
  getContentRoutes,
  initMdxParser,
  hasStub,
} from './common.mjs';

/**
 * Types
 * @typedef {import('./common.mjs').CheckResult} CheckResult
 * @typedef {import('fumadocs-core/source').VirtualFile} SourceFile
 * @typedef {ReturnType<typeof checkDeclarations>} Declarations
 * @typedef {import('fumadocs-core/source').Page} NavPage
 */

const { dirname, joinPath } = PathUtils;

/** @param file {string} */
const contentPath = (file) => file.slice('content/'.length);
const schema = metaSchema.extend({ tag: z.string().optional() });

// Match the non-file entries recognized by the Fumadocs page tree builder.
const link = /^(?:external:)?(?:\[[^\]]+\])?\[[^\]]+\]\([^)]+\)$/;
const separator = /^---(?:.+---)?$/;

/** @param content {ReturnType<typeof getContentFiles>} */
const readSource = ({ pages, metadata }) => {
  // Titles, icons, and search settings do not affect sidebar membership.
  /** @type {SourceFile[]} */
  const files = [];
  for (const file of pages) {
    files.push({ type: 'page', path: contentPath(file), data: {} });
  }
  const errors = [];
  for (const file of metadata) {
    try {
      const data = schema.parse(JSON.parse(readFileSync(file, 'utf8')));
      files.push({ type: 'meta', path: contentPath(file), data });
    } catch (error) {
      const message = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
      errors.push(`${file}: ${message}`);
    }
  }
  return { files, errors };
};

/** @param files {SourceFile[]} */
const indexFiles = (files) => {
  const pages = new Map();
  const folders = new Map();
  /** @param dir {string} */
  const addFolder = (dir) => {
    if (folders.has(dir)) return;
    folders.set(dir, { children: new Set() });
    if (dir) {
      const parent = dirname(dir);
      addFolder(parent);
      folders.get(parent).children.add(dir);
    }
  };
  for (const { type, path, data } of files) {
    const dir = dirname(path);
    addFolder(dir);
    if (type === 'meta') {
      folders.get(dir).meta = data;
    } else {
      pages.set(path, path);
      pages.set(path.replace(/\.mdx?$/i, ''), path);
    }
  }

  return { pages, folders };
};

/**
 * Fumadocs silently skips missing targets and can give one folder ownership of
 * a page declared by several folders. Validate the declarations before rendering.
 *
 * @param files {SourceFile[]}
 */
const checkDeclarations = (files) => {
  const { pages, folders } = indexFiles(files);
  /** @type {string[]} */
  const invalid = [];
  /** @type {string[]} */
  const duplicates = [];
  const declared = new Map();
  const hidden = new Set();
  const active = new Set();
  const visited = new Set();

  /** @param dir {string} */
  const visit = (dir) => {
    if (visited.has(dir)) return;
    visited.add(dir);
    active.add(dir);
    /** @type {{ children: Set<string>; meta?: import('fumadocs-core/source').MetaData }} */
    const { children, meta } = folders.get(dir);
    const file = 'content/' + joinPath(dir, 'meta.json');
    const edges = new Map();
    const excluded = new Set();
    /** @type {string | undefined} */
    let rest;

    /**
     * @param entry {string}
     * @param field {string}
     * @param [index] {boolean}
     */
    const resolve = (entry, field, index = false) => {
      const location = `${file} ${field} ${JSON.stringify(entry)}`;
      if (link.test(entry) || (!index && separator.test(entry))) return;
      if (!index && (entry === '...' || entry === 'z...a')) {
        if (rest) duplicates.push(`${location} repeats ${rest}`);
        rest = location;
        return;
      }
      const exclude = !index && entry.startsWith('!');
      const expand = !index && entry.startsWith('...');
      const name = entry.slice(exclude ? 1 : expand ? 3 : 0);
      const path = joinPath(dir, name);
      const isFolder = !index && folders.has(path);
      const page = expand ? undefined : pages.get(path);
      if (!name.trim() || (!isFolder && !page)) {
        const kind = expand ? 'folder' : index ? 'page' : 'page or folder';
        invalid.push(`${location} → missing ${kind} content/${path}`);
        return;
      }
      if (exclude) {
        if (isFolder) {
          excluded.add(path);
          hidden.add(path);
        }
        if (page) hidden.add(page);
        return;
      }
      const target = isFolder ? path : page;
      const previous = declared.get(target);
      if (previous) {
        duplicates.push(`${location} and ${previous} → content/${target}`);
      } else {
        declared.set(target, location);
      }
      if (isFolder) edges.set(path, location);
    };

    if (meta?.pagesIndex !== undefined) resolve(meta.pagesIndex, 'pagesIndex', true);
    meta?.pages?.forEach((entry, i) => resolve(entry, `pages[${i}]`));
    if (meta?.pages === undefined || rest) {
      for (const child of children) {
        if (!excluded.has(child) && !edges.has(child)) edges.set(child, rest ?? `content/${dir}`);
      }
    }
    for (const [child, location] of edges) {
      if (active.has(child)) {
        invalid.push(`${location} → navigation cycle through content/${child}`);
      } else {
        visit(child);
      }
    }
    active.delete(dir);
  };

  if (folders.has('')) visit('');
  const reachable = new Set(visited);
  // A disconnected folder can still contain invalid declarations.
  for (const dir of folders.keys()) visit(dir);
  return { invalid, duplicates, declared, hidden, folders, reachable };
};

/**
 * @param files {SourceFile[]}
 * @returns {NavPage[]}
 */
const renderPages = (files) => {
  const source = loader({
    baseUrl: '/',
    source: { files },
    pageTree: { generateFallback: false },
  });
  const tree = source.getPageTree();
  // Link entries have no local file reference. flattenTree includes folder indexes.
  return flattenTree(tree.children).flatMap((node) => source.getNodePage(node) ?? []);
};

/**
 * Check that all navigation paths are unique.
 *
 * @param navPages {NavPage[]}
 * @param declarations {Declarations}
 * @return {CheckResult}
 */
const checkUnique = (navPages, { duplicates, declared }) => {
  const routes = Map.groupBy(navPages, (it) => it.url);
  for (const [route, entries] of routes) {
    if (entries.length > 1) {
      const { path } = entries[0];
      const location = declared.get(path) ?? `content/${path}`;
      duplicates.push(`${route} appears ${entries.length} times (${location})`);
    }
  }
  if (duplicates.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Found duplicate navigation paths:',
        duplicates,
        'Navigation paths in meta.json files must be unique!',
      ),
    };
  }
  // Otherwise
  return { ok: true };
};
/**
 * Check that all navigation targets exist and don't form cycles.
 *
 * @param invalidPaths {string[]}
 * @return {CheckResult}
 */
const checkExist = (invalidPaths) => {
  if (invalidPaths.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Invalid navigation paths found:',
        invalidPaths,
        'Some navigation paths in meta.json files point to missing targets or form a cycle!',
      ),
    };
  }
  // Otherwise
  return { ok: true };
};

/**
 * Check that all existing pages are covered by meta.json files.
 *
 * @param pages {ReadonlySet<string>}
 * @param navPages {NavPage[]}
 * @param declarations {Declarations}
 * @return {Promise<CheckResult>}
 */
const checkCover = async (pages, navPages, { hidden, folders, reachable }) => {
  const uniqPages = new Set(navPages.map((it) => it.path));
  let parser;
  /** @type string[] */
  const stubPages = [];
  /** @type string[] */
  const forgottenPages = [];

  for (const file of pages) {
    const path = contentPath(file);
    // Present in the navigation or explicitly excluded
    if (uniqPages.has(path) || hidden.has(path)) continue;

    // Find the nearest reachable meta.json and check for excluded folders.
    let owner;
    let dir = dirname(path);
    while (!hidden.has(dir)) {
      if (!owner && reachable.has(dir) && folders.get(dir).meta?.pages) {
        owner = 'content/' + joinPath(dir, 'meta.json');
      }
      if (!dir) break;
      dir = dirname(dir);
    }
    if (hidden.has(dir)) continue;

    const message = owner ? `${file} (check ${owner})` : file;
    parser ??= await initMdxParser();
    // Lost from the navigation and not a stub
    if (!hasStub(parser, file)) {
      forgottenPages.push(message);
      continue;
    }
    // Lost from the navigation and is a stub,
    // which makes it be a warning, not an error
    stubPages.push(message);
  }
  if (stubPages.length !== 0) {
    const msg = 'Found stub pages not present in meta.json navigation!';
    console.log(composeWarningList(msg, stubPages));
  }
  if (forgottenPages.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Missing navigation entries for the following files:',
        forgottenPages,
        'Some non-stub pages are not present in meta.json files!',
      ),
    };
  }
  // Otherwise
  return { ok: true };
};

const main = async () => {
  console.log(); // intentional break

  // Running either one check or all checks
  const rawArgs = process.argv.slice(2);
  const argUnique = rawArgs.includes('unique'); // all references are unique
  const argExist = rawArgs.includes('exist'); // all referenced .mdx files exist
  const argCover = rawArgs.includes('cover') || rawArgs.includes('coverage');
  const args = [argUnique, argCover, argExist];
  const shouldRunAll = args.every((it) => it) || args.every((it) => !it);
  let errored = false;

  /**
   * @param res {CheckResult}
   * @param rawSuccessMsg {string}
   */
  const handleCheckResult = (res, rawSuccessMsg) => {
    if (!res.ok) {
      errored = true;
      console.log(res.error);
    } else {
      console.log(composeSuccess(rawSuccessMsg));
    }
    if (shouldRunAll) {
      console.log(); // intentional break
    }
  };

  const content = getContentFiles();
  const { files, errors } = readSource(content);
  if (errors.length !== 0) {
    console.log(
      composeErrorList('Invalid navigation metadata:', errors, 'Check the meta.json files!'),
    );
    process.exit(1);
  }

  const declarations = checkDeclarations(files);
  /** @type {NavPage[]} */
  let navPages = [];
  if (shouldRunAll || argUnique || argCover) {
    try {
      navPages = renderPages(files);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const routes = getContentRoutes(content.pages);
      const collisions = [...routes].filter(([, paths]) => paths.length > 1);
      console.log(
        composeErrorList(
          'Cannot build the sidebar:',
          [message, ...collisions.map(([route, paths]) => `${route} → ${paths.join(', ')}`)],
          'Check the navigation paths and page filenames!',
        ),
      );
      process.exit(1);
    }
  }

  if (shouldRunAll || argUnique) {
    console.log('🏁 Checking the uniqueness of navigation paths...');
    handleCheckResult(checkUnique(navPages, declarations), 'All paths are unique.');
  }

  if (shouldRunAll || argExist) {
    console.log('🏁 Checking the existence of navigation .mdx pages...');
    handleCheckResult(checkExist(declarations.invalid), 'All referenced pages exist.');
  }

  if (shouldRunAll || argCover) {
    console.log('🏁 Checking the coverage of .mdx pages by meta.json files...');
    handleCheckResult(
      await checkCover(content.pages, navPages, declarations),
      'All non-stub pages are present or explicitly excluded.',
    );
  }

  // In case of errors, exit with code 1
  if (errored) {
    process.exit(1);
  }
};

await main();
