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
import { posix } from 'node:path';

// Fumadocs
import { flattenTree } from 'fumadocs-core/page-tree';
import { FileSystem, loader, PathUtils } from 'fumadocs-core/source';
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
const schema = z.strictObject({
  ...metaSchema.shape,
  $schema: z.string().optional(),
  tag: z.string().optional(),
});

const link = /^(?:external:)?(?:\[[^\]]+\])?\[[^\]]+\]\([^)]+\)$/;
const separator = /^---(?:.+---|$)/;

/** @param content {ReturnType<typeof getContentFiles>} */
const readSource = ({ pages, metadata }) => {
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
const checkDeclarations = (files) => {
  /** @type {FileSystem<SourceFile>} */
  const storage = new FileSystem();
  const pages = new Map();
  for (const file of files) {
    storage.write(file.path, file);
    if (file.type === 'page') pages.set(file.path.replace(/\.mdx?$/i, ''), file.path);
  }
  /** @type {string[]} */
  const invalid = [];
  /** @type {string[]} */
  const duplicates = [];
  const declared = new Map();
  const hidden = new Set();
  const owners = new Map();
  const visited = new Map();

  /**
   * @param dir {string}
   * @param reachable {boolean}
   */
  const visit = (dir, reachable) => {
    if (visited.has(dir)) return;
    visited.set(dir, 'active');
    const metaPath = joinPath(dir, 'meta.json');
    const source = storage.read(metaPath);
    const meta = source?.type === 'meta' ? source.data : undefined;
    const file = 'content/' + metaPath;
    if (reachable && meta?.pages) owners.set(dir, file);
    const edges = new Map();
    const excluded = new Map();
    /** @type {string | undefined} */
    let rest;

    /**
     * @param entry {string}
     * @param field {string}
     */
    const resolve = (entry, field) => {
      const index = field === 'pagesIndex';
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
      const relative = posix.join('.', dir, name).replace(/\/$/, '');
      const path = relative === '.' ? '' : relative;
      const isFolder = !index && storage.folders.has(path);
      const page = pages.get(path) ?? (storage.read(path)?.type === 'page' ? path : undefined);
      const target = isFolder || expand ? path : (page ?? path);
      const entries = exclude ? excluded : declared;
      const previous = entries.get(target);
      if (previous) duplicates.push(`${location} and ${previous} → content/${target}`);
      else entries.set(target, location);

      if (!name.trim() || (!isFolder && (expand || !page))) {
        const kind = expand ? 'folder' : index ? 'page' : 'page or folder';
        invalid.push(`${location} → missing ${kind} content/${path}`);
      } else if (exclude) {
        if (isFolder && page) excluded.set(page, location);
      } else if (isFolder) {
        edges.set(path, location);
      } else {
        return page;
      }
    };

    const indexPage =
      meta?.pagesIndex === undefined ? undefined : resolve(meta.pagesIndex, 'pagesIndex');
    meta?.pages?.forEach((entry, i) => resolve(entry, `pages[${i}]`));
    for (const [path, location] of excluded) {
      if (!path || (dir && !path.startsWith(dir + '/') && path !== indexPage)) {
        invalid.push(`${location} → cannot exclude content/${path} from content/${dir}`);
      } else if (reachable) {
        hidden.add(path);
      }
    }
    if (meta?.pages === undefined || rest) {
      for (const child of storage.readDir(dir) ?? []) {
        if (!storage.folders.has(child) || excluded.has(child) || edges.has(child)) continue;
        edges.set(child, rest ?? `content/${dir}`);
      }
    }
    for (const [child, location] of edges) {
      if (visited.get(child) === 'active') {
        invalid.push(`${location} → navigation cycle through content/${child}`);
      } else {
        visit(child, reachable);
      }
    }
    visited.set(dir, 'done');
  };

  visit('', true);
  for (const dir of visited.keys()) hidden.delete(dir);
  for (const dir of storage.folders.keys()) visit(dir, false);
  return { invalid, duplicates, declared, hidden, owners };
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
  return flattenTree(tree.children).flatMap((node) => source.getNodePage(node) ?? []);
};

/**
 * Check that all navigation paths are unique.
 *
 * @param navPages {NavPage[]}
 * @param declarations {Declarations}
 * @return {CheckResult}
 */
const checkUnique = (navPages, { duplicates: repeated, declared }) => {
  const duplicates = [...repeated];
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
        'Some navigation paths in meta.json files point to missing targets, use invalid exclusions, or form a cycle!',
      ),
    };
  }
  // Otherwise
  return { ok: true };
};

/**
 * @param pages {ReadonlySet<string>}
 * @param navPages {NavPage[]}
 * @param declarations {Declarations}
 */
const findOmitted = (pages, navPages, { hidden, owners }) => {
  const listed = new Set(navPages.map((it) => it.path));
  const omitted = new Map();
  for (const file of pages) {
    let path = contentPath(file);
    // Present in the navigation
    if (listed.has(path)) continue;

    let owner;
    while (path && !hidden.has(path)) {
      path = dirname(path);
      owner ??= owners.get(path);
    }
    if (!path) omitted.set(file, owner ? `${file} (check ${owner})` : file);
  }
  return omitted;
};

/**
 * Check that all existing pages are covered by meta.json files.
 *
 * @param omitted {Map<string, string>}
 * @return {Promise<CheckResult & {stubPages: string[]}>}
 */
const checkCover = async (omitted) => {
  let parser;
  /** @type string[] */
  const stubPages = [];
  /** @type string[] */
  const forgottenPages = [];

  for (const [file, message] of omitted) {
    parser ??= await initMdxParser();
    try {
      // Lost from the navigation and not a stub
      if (!hasStub(parser, file)) {
        forgottenPages.push(message);
        continue;
      }
      // Lost from the navigation and is a stub,
      // which makes it be a warning, not an error
      stubPages.push(message);
    } catch (error) {
      forgottenPages.push(`${message}: ${String(error)}`);
    }
  }
  if (forgottenPages.length !== 0) {
    return {
      ok: false,
      stubPages,
      error: composeErrorList(
        'Missing navigation entries for the following files:',
        forgottenPages,
        'Some non-stub pages are not present in meta.json files!',
      ),
    };
  }
  // Otherwise
  return { ok: true, stubPages };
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

  /**
   * @param res {CheckResult}
   * @param rawSuccessMsg {string}
   */
  const handleCheckResult = (res, rawSuccessMsg) => {
    if (!res.ok) {
      process.exitCode = 1;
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
    process.exitCode = 1;
    return;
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
          [
            message,
            ...declarations.invalid,
            ...collisions.map(([route, paths]) => `${route} → ${paths.join(', ')}`),
          ],
          'Check the navigation paths and page filenames!',
        ),
      );
      process.exitCode = 1;
      return;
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
    const result = await checkCover(findOmitted(content.pages, navPages, declarations));
    if (result.stubPages.length !== 0) {
      const msg = 'Found stub pages not present in meta.json navigation!';
      console.log(composeWarningList(msg, result.stubPages));
    }
    handleCheckResult(result, 'All non-stub pages are present or explicitly excluded.');
  }
};

await main();
