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
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Common utils
import {
  ansiYellow,
  composeSuccess,
  composeWarning,
  composeError,
  composeErrorList,
  prefixWithSlash,
  getConfig,
  getNavLinksSet,
  getRedirects,
  expandRedirects,
  matchRedirect,
  $,
  findUnignoredFiles,
} from './common.mjs';

/**
 * Types
 * @typedef {import('./common.mjs').DocsConfig} DocsConfig
 * @typedef {import('./common.mjs').Redirect} Redirect
 * @typedef {import('./common.mjs').Sidebars} Sidebars
 * @typedef {import('./common.mjs').SidebarItem} SidebarItem
 * @typedef {import('./common.mjs').CheckResult} CheckResult
 */

/**
 * @param config {Readonly<DocsConfig>} Local vercel.json configuration
 * @returns {Redirect[] | {ok: false, error: string}}
 */
const getCheckedRedirects = (config) => {
  try {
    return expandRedirects(getRedirects(config));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: composeError(message) };
  }
};

/**
 * @param {Redirect[]} redirects
 * @param {string} link Navigation path under /content
 * @param {RegExp} suffix Directory index suffix
 */
const hasRedirect = (redirects, link, suffix) => {
  const path = link.slice('/content'.length);
  const directory = path.replace(suffix, '');
  return redirects.some(
    (it) =>
      matchRedirect(it, path) !== undefined ||
      (directory !== path && matchRedirect(it, directory) !== undefined),
  );
};

/**
 * Check that all sources in the redirects array are unique,
 * don't point to themselves, and don't override the existing structure paths
 *
 * @param config {Readonly<DocsConfig>} Local vercel.json configuration
 * @return {CheckResult}
 */
const checkUnique = (config) => {
  const redirects = getCheckedRedirects(config);
  if (!Array.isArray(redirects)) return redirects;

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
  /** @param src {string} */
  const fmt = (src) => prefixWithSlash(src).replace(/#.*$/, '').replace(/\?.*$/, '');
  const loops = redirects
    .filter((it) => fmt(it.source.replace(/\(\.\+\)/g, '')) === fmt(it.destination))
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
  const navLinks = getNavLinksSet();
  const paths = [...navLinks].map((link) => link.slice('/content'.length));
  const navOverrides = redirects
    .filter((it) =>
      it.source.includes('/:')
        ? paths.some((path) => matchRedirect(it, path) !== undefined)
        : navLinks.has(fmt(it.source)),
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

/**
 * Check that all destinations in the redirects array point to existing files
 *
 * @param config {Readonly<DocsConfig>} Local vercel.json configuration
 * @return {CheckResult}
 */
const checkExist = (config) => {
  const redirects = getCheckedRedirects(config);
  if (!Array.isArray(redirects)) return redirects;

  // Tracking found special destinations
  const specialDestinationsExist = {
    todos: false,
    notFound: false,
    issues: false,
    olderDocs: false,
    otherGithubLinks: false,
    wikiLinks: false,
    otherExternalLinks: false,
  };

  /**
   * @param path {string}
   * @returns boolean
   */
  const pathIsSpecial = (path) => {
    // Links
    if (path.startsWith('http')) {
      if (path.includes('github.com/ton-blockchain/docs/issues')) {
        specialDestinationsExist.issues = true;
      } else if (
        path.startsWith('https://github.com/') ||
        path.startsWith('https://gist.github.com/')
      ) {
        specialDestinationsExist.otherGithubLinks = true;
      } else if (path.startsWith('https://en.wikipedia.org/')) {
        specialDestinationsExist.wikiLinks = true;
      } else if (path.startsWith('https://old-docs.ton.org/')) {
        specialDestinationsExist.olderDocs = true;
      } else {
        specialDestinationsExist.otherExternalLinks = true;
      }
      return true;
    }
    // TODOs
    if (path.startsWith('TODO')) {
      specialDestinationsExist.todos = true;
      return true;
    }
    // Explicit 404s
    if (path === '/404') {
      specialDestinationsExist.notFound = true;
      return true;
    }
    // Auto-generated LLMs index
    if (path === '/llms.txt') {
      return true;
    }
    // Otherwise
    return false;
  };

  /**
   * @param path {string}
   * @returns {{ files: 'one'; path: string } | { files: 'many'; paths: string[] } | { files: 'none' }}
   */
  const pathFindFiles = (path) => {
    const cleanedPath = path.replace(/^\/+/, '').replace(/#.*$/, '').replace(/\?.*$/, '');
    const relPath = cleanedPath === '' ? 'content' : `content/${cleanedPath}`;
    const existingFiles = [
      `${relPath}/index.mdx`,
      `${relPath}/index.md`,
      `${relPath}.mdx`,
      `${relPath}.md`,
      `${relPath}`,
    ].filter((it) => existsSync(it) && statSync(it).isFile());

    if (existingFiles.length === 0) {
      return { files: 'none' };
    }
    if (existingFiles.length === 1) {
      return { files: 'one', path: existingFiles[0] };
    }
    return { files: 'many', paths: existingFiles };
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
   * @param attemptsLeft {number}
   * @param trace {string[]}
   * @returns {{ ok: boolean; trace: string[] }}
   */
  const pathFindWithTrace = (path, attemptsLeft, trace) => {
    if (attemptsLeft > 3) {
      return {
        ok: false,
        trace: trace.concat(
          `Cannot have redirects more than 3 levels deep, received: ${attemptsLeft}`,
        ),
      };
    }
    if (attemptsLeft <= 0) {
      return {
        ok: false,
        trace: trace.concat(`Recursed too deep already, skipping: ${path}`),
      };
    }
    if (pathIsSpecial(path)) {
      return {
        ok: true,
        trace: trace.concat(`The destination is special, skipping: ${path}`),
      };
    }
    if (path === '/') {
      return {
        ok: true,
        trace: trace.concat(`The destination is a home page, skipping: ${path}`),
      };
    }
    const foundFiles = pathFindFiles(path);
    if (foundFiles.files === 'one') {
      return {
        ok: true,
        trace: trace.concat(`Found a file under the destination: ${path} → ${foundFiles.path}`),
      };
    }
    if (foundFiles.files === 'many') {
      return {
        ok: false,
        trace: trace.concat(
          `Multiple files found under the same destination: ${path} → ${foundFiles.paths.join(', ')}`,
        ),
      };
    }
    // None, need to look in redirect sources or bail.
    const pathname = path.replace(/[?#].*$/, '');
    for (const redirect of redirects) {
      const next = matchRedirect(redirect, pathname);
      if (next !== undefined) {
        return pathFindWithTrace(next, attemptsLeft - 1, trace.concat(path));
      }
    }
    return {
      ok: false,
      trace: trace.concat(`No file nor a deeper redirect found for this destination: ${path}`),
    };
  };

  // Only concrete paths can be checked against the filesystem.
  const uniqDests = [...new Set(redirects.map((it) => it.destination))].filter(
    (path) => !path.split(/[?#]/, 1)[0].includes('/:'),
  );
  const processedDests = uniqDests.map((it) =>
    pathFindWithTrace(it, maxRecursionLevelPerRedirect, []),
  );
  const invalidatedTraces = processedDests
    .filter((it) => {
      if (process.env.DEBUG && process.env.DEBUG === 'true') {
        console.log(it);
      }
      // Trace must be non-zero
      return !it.ok && it.trace.length !== 0;
    })
    .map((it) => it.trace);
  if (specialDestinationsExist.issues) {
    console.log(composeWarning('Found GitHub docs repo issue destinations!'));
  }
  if (specialDestinationsExist.todos) {
    console.log(composeWarning('Found TODO-prefixed destinations!'));
  }
  if (specialDestinationsExist.notFound) {
    console.log(composeWarning('Found explicit 404 destinations!'));
  }
  if (specialDestinationsExist.olderDocs) {
    console.log(composeWarning('Found destinations that point to old-docs.ton.org!'));
  }
  // NOTE: this and other special destinations are not currently needed, but their checks must be required in the future.
  // if (specialDestinationsExist.otherExternalLinks) {
  //   console.log(composeWarning('Found third-party URLs outside of GitHub or English Wikipedia!'));
  // }
  if (invalidatedTraces.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Unreachable or nonexistent redirect destinations found:',
        invalidatedTraces.map((it) => {
          if (it.length === 1) {
            return it.join('');
          }
          return it.slice(0, -1).join('\n  → ') + '\n  → ' + it.slice(-1).join('');
        }),
        'Some redirect destinations in vercel.json do not exist or are unreachable!',
      ),
    };
  }
  // Otherwise
  return { ok: true };
};

/**
 * Check redirects against the previous TON Documentation URLs.
 * Ensures that old routes point to new files or even anchors.
 *
 * @param config {Readonly<DocsConfig>} Parsed vercel.json configuration
 * @return {Promise<CheckResult>}
 */
const checkPrevious = async (config) => {
  const redirects = getCheckedRedirects(config);
  if (!Array.isArray(redirects)) return redirects;

  // 1. Take the sidebars.js module from the previous TON Docs
  const sidebarsPath = join('scripts', 'sidebars');
  if (!existsSync(join(sidebarsPath, 'sidebars.js'))) {
    return {
      ok: false,
      error: composeError(`sidebars.js was not found in ${sidebarsPath}`),
    };
  }
  /** @type Readonly<Sidebars> */
  const sidebarsModule = Object.freeze((await import('./sidebars/sidebars.js')).default);
  // 2. Process sidebars.js and extract all URLs
  const sidebarsKeys = Object.keys(sidebarsModule);
  /** @type string[] */
  const prevLinks = [];
  sidebarsKeys.forEach((key) => {
    const sidebar = sidebarsModule[key];
    /** @param sb {SidebarItem} */
    const processItem = (sb) => {
      if (typeof sb === 'string') {
        prevLinks.push(prefixWithSlash(sb));
        return;
      }
      switch (sb.type) {
        case 'doc':
        case 'ref':
          prevLinks.push(prefixWithSlash(sb.id));
          break;
        case 'link':
          if (sb.href.startsWith('/') || !sb.href.startsWith('http')) {
            prevLinks.push(prefixWithSlash(sb.href));
          }
          break;
        case 'category':
          if (sb.link) {
            if (sb.link.type === 'doc') {
              prevLinks.push(prefixWithSlash(sb.link.id));
            } else if (sb.link.type === 'generated-index' && sb.link.slug) {
              prevLinks.push(prefixWithSlash(sb.link.slug));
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

  // 3. Process meta.json and content/ and compare their structure and redirects to old links
  const currLinks = getNavLinksSet();
  const prevOnlyLinks = prevLinks.filter((it) => !currLinks.has(it));
  if (prevOnlyLinks.length === 0) {
    return { ok: true };
  }

  const missingSources = prevOnlyLinks.filter(
    (it) => !hasRedirect(redirects, it, /\/(index|README)$/),
  );
  if (missingSources.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Missing pages or redirects for the following URLs:',
        missingSources,
        'Some URLS in the previous TON Documentation do not have corresponding pages or redirect sources in vercel.json!',
      ),
    };
  }

  // Otherwise
  return { ok: true };
};

/**
 * Check redirects against the upstream meta.json and content/ structure.
 * Ensures that changes made to the file structure in the PR
 * provide necessary redirects in case local links
 * deviated from the links on the main branch.
 *
 * @param localConfig {Readonly<DocsConfig>} Local vercel.json configuration
 * @return {Promise<CheckResult>}
 */
const checkUpstream = async (localConfig) => {
  const redirects = getCheckedRedirects(localConfig);
  if (!Array.isArray(redirects)) return redirects;

  const findUnignoredMdxUpstream = () => {
    const originCmd = $('git config --get remote.origin.url');
    if (!originCmd.ok) return [];
    const gitRepo = originCmd.out.trim();
    const cwd = process.cwd();
    const tmp = tmpdir();
    const repo = join(tmp, 'ton-docs-1000');
    const isCloned = existsSync(repo) && statSync(repo).isDirectory();
    if (isCloned) {
      process.chdir(repo); // NOTE: in another dir, restore the cwd
      const fetchCmd = $('git fetch');
      const pullCmd = $('git pull');
      if (!fetchCmd.ok || !pullCmd.ok) {
        process.chdir(cwd); // NOTE: restoring the cwd
        return [];
      }
    } else {
      const gitCmd = $(`git clone --depth=1 ${gitRepo} ${repo}`);
      if (!gitCmd.ok) return [];
      process.chdir(repo);
    }
    const files = findUnignoredFiles('mdx').map((it) => prefixWithSlash(it.replace(/\.mdx$/i, '')));
    process.chdir(cwd); // NOTE: restoring the cwd
    return files;
  };

  const upstreamNavLinks = Object.freeze(new Set(findUnignoredMdxUpstream()));
  const localNavLinks = new Set([...getNavLinksSet()].map((it) => it.replace(/\/index$/, '')));

  const upstreamOnlyLinks = [...upstreamNavLinks].filter(
    (it) => !localNavLinks.has(it.replace(/\/index$/, '')),
  );
  if (upstreamOnlyLinks.length === 0) {
    return { ok: true };
  }

  const missingSources = upstreamOnlyLinks.filter((it) => !hasRedirect(redirects, it, /\/index$/));
  if (missingSources.length !== 0) {
    return {
      ok: false,
      error: composeErrorList(
        'Missing pages or redirects for the following upstream URLs:',
        missingSources,
        [
          'Local vercel.json does not have corresponding pages or redirect sources for some URLs in the upstream meta.json and content/ structure!',
          `${ansiYellow('How to fix:')} if you did not rename, move, or delete any pages in meta.json files or content/ directory, merge the latest main branch into your branch. Otherwise, add necessary redirects pointing to existing pages.`,
        ].join('\n'),
      ),
    };
  }

  // Otherwise
  return { ok: true };
};

const main = async () => {
  const config = getConfig();
  console.log(); // intentional break

  // Environment variables
  const allowNet = Boolean(process.env.ALLOW_NET ?? false);

  // Running either one check or all checks
  const rawArgs = process.argv.slice(2);
  const argUnique = rawArgs.includes('unique'); // all sources are unique
  const argExist = rawArgs.includes('exist'); // all destinations exist
  const argPrevious = rawArgs.includes('previous'); // sources cover previous TON Docs
  const argUpstream = rawArgs.includes('upstream'); // sources cover upstream meta.json and content/ structure
  const args = [argUnique, argExist, argPrevious, argUpstream];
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

  if (shouldRunAll || argUnique) {
    console.log('🏁 Checking the uniqueness of redirect sources in vercel.json...');
    handleCheckResult(checkUnique(config), 'All sources are unique.');
  }

  if (shouldRunAll || argExist) {
    console.log('🏁 Checking the existence of redirect destinations in vercel.json...');
    handleCheckResult(checkExist(config), 'All non-TODO, local destinations exist.');
  }

  if (shouldRunAll || argPrevious) {
    console.log('🏁 Checking redirects against the previous TON Documentation...');
    handleCheckResult(await checkPrevious(config), 'Full coverage.');
  }

  if (shouldRunAll || argUpstream) {
    console.log('🏁 Checking redirects against the upstream meta.json and content/ structure...');
    if (allowNet) {
      handleCheckResult(await checkUpstream(config), 'Full coverage.');
    } else {
      console.log('Skipped: ALLOW_NET env variable is unset or empty.');
    }
  }

  // In case of errors, exit with code 1
  if (errored) {
    process.exit(1);
  }
};

await main();
