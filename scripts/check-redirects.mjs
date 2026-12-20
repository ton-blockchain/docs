/*─────────────────────────────────────────────────────────────────────────────╗
│                                  IMPORTANT:                                  │
│  Run this script from the root of the docs, not from the scripts directory!  │
╞══════════════════════════════════════════════════════════════════════════════╡
│  The script can check:                                                       │
│  1. Uniqueness of redirect sources                                           │
│  2. Existence of redirect destination files                                  │
│  3. Redirects against the previous TON Documentation URLs                    │
│  4. Redirects against the upstream meta.json and content/ structure          │
│                                                                              │
│  By default, it checks all, but to only check either specify `unique`,       │
│  `exist`, `previous` or `upstream` as a command-line argument, respectively. │
│                                                                              │
│  For example, this command will run the 1st check only:                      │
│  $ node scripts/check-redirects.mjs previous                                 │
╚─────────────────────────────────────────────────────────────────────────────*/

// Node.js
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Common utils
import {
  ansiYellow,
  composeSuccess,
  composeWarning,
  composeError,
  composeErrorList,
  getConfig,
  getContentFiles,
  getRepoFiles,
  loadContent,
  getRedirects,
  expandRedirects,
  matchRedirect,
} from './common.mjs';

/**
 * Types
 * @typedef {ReadonlyMap<string, string>} Routes
 * @typedef {{ok: boolean; trace: string[]; special?: string}} Destination
 * @typedef {import('./common.mjs').Redirect} Redirect
 * @typedef {import('./common.mjs').Sidebars} Sidebars
 * @typedef {import('./common.mjs').SidebarItem} SidebarItem
 * @typedef {import('./common.mjs').CheckResult} CheckResult
 */

/** @param files {string[]} */
const getRoutes = (files) => {
  const { pages } = getContentFiles(files);
  const source = loadContent(pages);
  return new Map(source.getPages().map((page) => [page.url, 'content/' + page.path]));
};

/** @param path {string} */
const pathname = (path) => path.replace(/[?#].*$/, '');

/**
 * Check that all sources in the redirects array are unique,
 * don't point to themselves, and don't override the existing structure paths
 *
 * @param redirects {Redirect[]}
 * @param routes {Routes}
 * @return {CheckResult}
 */
const checkUnique = (redirects, routes) => {
  /** @type {Set<string>} */
  const seen = new Set();
  const duplicates = [];
  for (const { source } of redirects) {
    const pattern = source.replace(/:[A-Za-z]\w*/g, ':param');
    if (seen.has(pattern)) duplicates.push(source);
    seen.add(pattern);
  }
  /** @type string[] */
  const errors = [];
  if (duplicates.length !== 0) {
    errors.push(
      composeErrorList(
        'Found duplicate sources in the redirects array:',
        duplicates,
        'Redirect sources in vercel.json must be unique!',
      ),
    );
  }
  const loops = redirects
    .filter((it) => pathname(it.source.replace(/\(\.\+\)/g, '')) === pathname(it.destination))
    .map((it) => it.source);
  if (loops.length !== 0) {
    errors.push(
      composeErrorList(
        'Found sources that lead to themselves, i.e., circular references:',
        loops,
        'Redirect sources in vercel.json must not self-reference in destinations!',
      ),
    );
  }
  const paths = [...routes.keys()];
  const navOverrides = redirects
    .filter((it) =>
      it.source.includes('/:')
        ? paths.some((path) => matchRedirect(it, path) !== undefined)
        : routes.has(pathname(it.source)),
    )
    .map((it) => it.source);
  if (navOverrides.length !== 0) {
    errors.push(
      composeErrorList(
        'Found sources that override pages in the vercel.json structure:',
        navOverrides,
        'Redirect sources in vercel.json must not replace existing paths!',
      ),
    );
  }
  const noExplicitPermanent = redirects.filter(
    (it) => it.permanent === undefined || typeof it.permanent !== 'boolean',
  );
  if (noExplicitPermanent.length !== 0) {
    errors.push(
      composeErrorList(
        'Found sources with unset `permanent` field (neither `true` nor `false`):',
        noExplicitPermanent.map((it) => it.source),
        'All redirects must set the `permanent` field to a boolean value!',
      ),
    );
  }
  // If there are any errors
  if (errors.length !== 0) {
    return {
      ok: false,
      error: errors.join('\n...and '),
    };
  }
  // Otherwise
  return { ok: true };
};

/** @param path {string} */
const specialDestination = (path) => {
  // Links
  if (/^https?:\/\//i.test(path)) {
    if (path.includes('github.com/ton-blockchain/docs/issues')) return 'issues';
    if (path.startsWith('https://github.com/') || path.startsWith('https://gist.github.com/'))
      return 'otherGithubLinks';
    if (path.startsWith('https://en.wikipedia.org/')) return 'wikiLinks';
    if (path.startsWith('https://old-docs.ton.org/')) return 'olderDocs';
    return 'otherExternalLinks';
  }
  // TODOs
  if (path.startsWith('TODO')) return 'todos';
  // Explicit 404s
  if (path === '/404') return 'notFound';
  // Auto-generated LLMs index
  if (path === '/llms.txt') return 'llms';
};

/**
 * @param path {string}
 * @param redirects {Redirect[]}
 */
const findRedirect = (path, redirects) => {
  for (const redirect of redirects) {
    const next = matchRedirect(redirect, path);
    if (next !== undefined) return next;
  }
};

/**
 * Recursively look for the destination up to N times deep.
 * After that, the search function should forcibly terminate
 * and produce an error with a complete trace.
 *
 * This is tied to the limitations of the documentation framework.
 * DO NOT INCREASE without prior testing. Or ever.
 */
const maxRecursionLevelPerRedirect = 3;

/**
 * @param path {string}
 * @param redirects {Redirect[]}
 * @param routes {Routes}
 * @param trace {string[]}
 * @returns {Destination}
 */
const pathFindWithTrace = (path, redirects, routes, trace = []) => {
  if (trace.length >= maxRecursionLevelPerRedirect) {
    return {
      ok: false,
      trace: trace.concat(`Recursed too deep already, skipping: ${path}`),
    };
  }
  const url = pathname(path);
  const special = specialDestination(url);
  if (special) {
    return {
      ok: true,
      special,
      trace: trace.concat(`The destination is special, skipping: ${path}`),
    };
  }
  if (url === '/') {
    return {
      ok: true,
      trace: trace.concat(`The destination is a home page, skipping: ${path}`),
    };
  }
  const file = routes.get(url);
  if (file) {
    return {
      ok: true,
      trace: trace.concat(`Found a file under the destination: ${path} → ${file}`),
    };
  }
  // None, need to look in redirect sources or bail.
  const next = findRedirect(url, redirects);
  if (next !== undefined) return pathFindWithTrace(next, redirects, routes, trace.concat(path));
  return {
    ok: false,
    trace: trace.concat(`No file nor a deeper redirect found for this destination: ${path}`),
  };
};

/**
 * @param paths {Iterable<string>}
 * @param redirects {Redirect[]}
 * @param routes {Routes}
 * @param [suffix] {RegExp}
 */
const findMissingSources = (paths, redirects, routes, suffix) => {
  const missing = [];
  for (const path of paths) {
    if (routes.has(path)) continue;
    let dest = findRedirect(path, redirects);
    if (dest === undefined && suffix?.test(path)) {
      const directory = path.replace(suffix, '') || '/';
      if (routes.has(directory)) continue;
      dest = findRedirect(directory, redirects);
    }
    if (dest === undefined) {
      missing.push(path);
      continue;
    }
    const result = pathFindWithTrace(dest, redirects, routes);
    if (!result.ok) missing.push([path, ...result.trace].join('\n  → '));
  }
  return missing;
};

/** @param results {Destination[]} */
const reportDestinations = (results) => {
  if (process.env.DEBUG === 'true') {
    for (const result of results) console.log(result);
  }
  // Tracking found special destinations
  const special = new Set(results.map((it) => it.special));
  if (special.has('issues')) {
    console.log(composeWarning('Found GitHub docs repo issue destinations!'));
  }
  if (special.has('todos')) {
    console.log(composeWarning('Found TODO-prefixed destinations!'));
  }
  if (special.has('notFound')) {
    console.log(composeWarning('Found explicit 404 destinations!'));
  }
  if (special.has('olderDocs')) {
    console.log(composeWarning('Found destinations that point to old-docs.ton.org!'));
  }
  // NOTE: this and other special destinations are not currently needed, but their checks must be required in the future.
  // if (special.has('otherExternalLinks')) {
  //   console.log(composeWarning('Found third-party URLs outside of GitHub or English Wikipedia!'));
  // }
};

/**
 * Check that all destinations in the redirects array point to existing files
 *
 * @param results {Destination[]}
 * @return {CheckResult}
 */
const checkExist = (results) => {
  const invalidatedTraces = results.filter((it) => !it.ok).map((it) => it.trace.join('\n  → '));
  if (invalidatedTraces.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Unreachable or nonexistent redirect destinations found:',
        invalidatedTraces,
        'Some redirect destinations in vercel.json do not exist or are unreachable!',
      ),
    };
  }
  // Otherwise
  return { ok: true };
};

const readPreviousLinks = async () => {
  // 1. Take the sidebars.js module from the previous TON Docs
  const sidebarsPath = join('scripts', 'sidebars');
  if (!existsSync(join(sidebarsPath, 'sidebars.js'))) {
    throw new Error(`sidebars.js was not found in ${sidebarsPath}`);
  }
  /** @type Readonly<Sidebars> */
  const sidebarsModule = Object.freeze((await import('./sidebars/sidebars.js')).default);
  // 2. Process sidebars.js and extract all URLs
  const sidebarsKeys = Object.keys(sidebarsModule);
  /** @type {Set<string>} */
  const prevLinks = new Set();
  /** @param path {string} */
  const add = (path) => prevLinks.add('/' + pathname(path).replace(/^\/+/, ''));
  sidebarsKeys.forEach((key) => {
    const sidebar = sidebarsModule[key];
    /** @param sb {SidebarItem} */
    const processItem = (sb) => {
      if (typeof sb === 'string') {
        add(sb);
        return;
      }
      switch (sb.type) {
        case 'doc':
        case 'ref':
          add(sb.id);
          break;
        case 'link':
          if (sb.href.startsWith('/') || !sb.href.startsWith('http')) {
            add(sb.href);
          }
          break;
        case 'category':
          if (sb.link) {
            if (sb.link.type === 'doc') {
              add(sb.link.id);
            } else if (sb.link.type === 'generated-index' && sb.link.slug) {
              add(sb.link.slug);
            }
          }
          sb.items.forEach(processItem);
          break;
        case 'autogenerated':
        case 'html':
        default:
          break;
      }
    };
    sidebar.forEach(processItem);
  });

  return prevLinks;
};

/**
 * Check redirects against the previous TON Documentation URLs.
 * Ensures that old routes point to new files or even anchors.
 *
 * @param redirects {Redirect[]}
 * @param routes {Routes}
 * @param prevLinks {Set<string>}
 * @return {CheckResult}
 */
const checkPrevious = (redirects, routes, prevLinks) => {
  const missingSources = findMissingSources(prevLinks, redirects, routes, /\/(index|README)$/);
  if (missingSources.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Missing pages or redirects for the following URLs:',
        missingSources,
        'Some URLs in the previous TON Documentation do not have corresponding pages or valid redirects in vercel.json!',
      ),
    };
  }

  // Otherwise
  return { ok: true };
};

const readUpstreamRoutes = () => {
  /** @param args {string[]} */
  const git = (...args) => {
    const result = spawnSync('git', args, { encoding: 'utf8', timeout: 600_000 });
    if (result.status !== 0)
      throw result.error ?? new Error(result.stderr.trim() || 'Cannot read origin/main.');
    return result.stdout;
  };
  const origin = git('config', '--get', 'remote.origin.url').trim();
  const repo = mkdtempSync(join(tmpdir(), 'ton-docs-'));
  try {
    git(
      'clone',
      '--quiet',
      '--bare',
      '--depth=1',
      '--filter=blob:none',
      '--branch',
      'main',
      '--',
      origin,
      repo,
    );
    const files = git('-C', repo, 'ls-tree', '-rz', 'refs/heads/main', '--', 'content/')
      .split('\0')
      .filter((entry) => entry.startsWith('100'))
      .map((entry) => entry.slice(entry.indexOf('\t') + 1));
    return getRoutes(files);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
};

/**
 * Check redirects against the upstream meta.json and content/ structure.
 * Ensures that changes made to the file structure in the PR
 * provide necessary redirects in case local links
 * deviated from the links on the main branch.
 *
 * @param redirects {Redirect[]}
 * @param routes {Routes}
 * @param upstream {Routes}
 * @return {CheckResult}
 */
const checkUpstream = (redirects, routes, upstream) => {
  const missingSources = findMissingSources(upstream.keys(), redirects, routes);
  if (missingSources.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Missing pages or redirects for the following upstream URLs:',
        missingSources,
        [
          'Some upstream URLs do not have corresponding pages or valid redirects in vercel.json!',
          `${ansiYellow('How to fix:')} if you did not rename, move, or delete any pages in meta.json files or content/ directory, merge the latest main branch into your branch. Otherwise, add necessary redirects pointing to existing pages.`,
        ].join('\n'),
      ),
    };
  }

  // Otherwise
  return { ok: true };
};

const main = async () => {
  console.log(); // intentional break

  // Environment variables
  const allowNet = /^(1|true)$/i.test(process.env.ALLOW_NET ?? '');

  // Running either one check or all checks
  const rawArgs = process.argv.slice(2);
  const argUnique = rawArgs.includes('unique'); // all sources are unique
  const argExist = rawArgs.includes('exist'); // all destinations exist
  const argPrevious = rawArgs.includes('previous'); // sources cover previous TON Docs
  const argUpstream = rawArgs.includes('upstream'); // sources cover upstream meta.json and content/ structure
  const args = [argUnique, argExist, argPrevious, argUpstream];
  const shouldRunAll = args.every((it) => it) || args.every((it) => !it);
  const upstreamTitle =
    '🏁 Checking redirects against the upstream meta.json and content/ structure...';
  const skipped = 'Skipped: ALLOW_NET is not set to true or 1.';
  if (!allowNet && argUpstream && !argUnique && !argExist && !argPrevious) {
    console.log(upstreamTitle);
    console.log(skipped);
    return;
  }

  const redirects = expandRedirects(getRedirects(getConfig()));
  const routes = getRoutes(getRepoFiles('content'));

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

  if (shouldRunAll || argUnique) {
    console.log('🏁 Checking the uniqueness of redirect sources in vercel.json...');
    handleCheckResult(checkUnique(redirects, routes), 'All sources are unique.');
  }

  if (shouldRunAll || argExist) {
    console.log('🏁 Checking the existence of redirect destinations in vercel.json...');
    // Only concrete paths can be checked against the filesystem.
    const uniqDests = new Set(redirects.map((it) => it.destination));
    const results = [...uniqDests]
      .filter((path) => !pathname(path).includes('/:'))
      .map((path) => pathFindWithTrace(path, redirects, routes));
    reportDestinations(results);
    handleCheckResult(checkExist(results), 'All non-TODO, local destinations exist.');
  }

  if (shouldRunAll || argPrevious) {
    console.log('🏁 Checking redirects against the previous TON Documentation...');
    handleCheckResult(
      checkPrevious(redirects, routes, await readPreviousLinks()),
      'Full coverage.',
    );
  }

  if (shouldRunAll || argUpstream) {
    console.log(upstreamTitle);
    if (allowNet) {
      handleCheckResult(checkUpstream(redirects, routes, readUpstreamRoutes()), 'Full coverage.');
    } else {
      console.log(skipped);
    }
  }
};

try {
  await main();
} catch (error) {
  console.log(composeError(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
