// Node.js
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

import { createGetUrl, getSlugs, loader } from 'fumadocs-core/source';

// Remark
import { remark } from 'remark';
import { visitParents } from 'unist-util-visit-parents';

/**
 * Vercel
 * @typedef {import('@vercel/config/v1').VercelConfig} DocsConfig
 */

/**
 * Docusaurus
 * @typedef {import('./sidebars/sidebars.d.ts').SidebarsConfig} Sidebars
 * @typedef {import('./sidebars/sidebars.d.ts').SidebarItemConfig} SidebarItem
 * @typedef {import('./sidebars/sidebars.d.ts').SidebarItemDoc} ItemDoc
 * @typedef {import('./sidebars/sidebars.d.ts').SidebarItemLink} ItemLink
 * @typedef {import('./sidebars/sidebars.d.ts').SidebarItemCategoryBase} ItemCat
 */

/**
 * Custom
 * @typedef {{ok: true} | {ok: false; error: string}} CheckResult
 */

// WARN: Must match Next.js static build output folder
export const outDir = 'out';

// WARN: Must match gitConfig.repo in src/lib/shared.ts
export const prefix = '/docs';

// WARN: Must match next.config.static.ts isVercelBuild
export const isVercelBuild = process.env.VERCEL === '1';

// WARN: Must match next.config.static.ts isGitHubPagesBuild
export const isGitHubPagesBuild = process.env.GITHUB_PAGES === 'true';

// WARN: Must match next.config.static.ts isCloudflarePagesBuild
export const isCloudflarePagesBuild = process.env.CF_PAGES === '1';

// WARN: Must match next.config.static.ts isLocalBuild
export const isLocalBuild = !isGitHubPagesBuild && !isVercelBuild && !isCloudflarePagesBuild;

/** @param src {string} */
export function ansiRed(src) {
  return `\x1b[31m${src}\x1b[0m`;
}

/** @param src {string} */
export function ansiBoldRed(src) {
  return `\x1b[1;31m${src}\x1b[0m`;
}

/** @param src {string} */
export function ansiGreen(src) {
  return `\x1b[32m${src}\x1b[0m`;
}

/** @param src {string} */
export function ansiBoldGreen(src) {
  return `\x1b[1;32m${src}\x1b[0m`;
}

/** @param src {string} */
export function ansiYellow(src) {
  return `\x1b[33m${src}\x1b[0m`;
}

/** @param src {string} */
export function ansiBoldYellow(src) {
  return `\x1b[1;33m${src}\x1b[0m`;
}

/** @param src {string} */
export function ansiBold(src) {
  return `\x1b[1m${src}\x1b[0m`;
}

/**
 * Forms a string with the following contents:
 *
 * ```
 * brief:
 * - list[0]
 * - list[1]
 * - ...
 * - list[n - 1]
 *
 * Error: msg
 * ```
 *
 * @param brief {string} Brief description of list items
 * @param list {string[]} List of inline error messages
 * @param msg {string} Complete description of the error message
 */
export function composeErrorList(brief, list, msg) {
  return [ansiRed(brief), '- ' + list.join('\n- '), `\n${ansiRed('Error:')} ${msg}`].join('\n');
}

/** @param msg {string} */
export function composeError(msg) {
  return `${ansiRed('Error:')} ${msg}`;
}

/**
 * Forms a string with the following contents:
 *
 * ```
 * Warning: msg
 * - list[0]
 * - list[1]
 * - ...
 * - list[n - 1]
 * ```
 *
 * @param msg {string} Complete description of the warning message
 * @param list {string[]} List of inline warning messages
 */
export function composeWarningList(msg, list) {
  return [`${ansiYellow('Warning:')} ${msg}`, '- ' + list.join('\n- ')].join('\n');
}

/** @param msg {string} */
export function composeWarning(msg) {
  return `${ansiYellow('Warning:')} ${msg}`;
}

/** @param msg {string} */
export function composeSuccess(msg) {
  return `${ansiGreen('Success:')} ${msg}`;
}

/**
 * @param shouldRunAll {boolean}
 * @returns {(res: CheckResult, rawSuccessMsg: string) => void}
 */
export function createCheckReporter(shouldRunAll) {
  return (res, rawSuccessMsg) => {
    if (!res.ok) process.exitCode = 1;
    console.log(res.ok ? composeSuccess(rawSuccessMsg) : res.error);
    if (shouldRunAll) console.log(); // intentional break
  };
}

/**
 * Synchronously runs a single command (no pipes!) and returns its exit code.
 * NOTE: Consider making it into a template literal handler.
 *
 * @param command {string}
 * @param [opts] {Options}
 *
 * @typedef Options
 * @property [timeout] {number} seconds, defaults to 60 * 10, i.e., 10 minutes
 * @property [quiet] {boolean} only log errors, defaults to true
 * @property [silent] {boolean} log nothing, defaults to false
 *
 * @returns {{
 *   ok: true,
 *   code: number,
 *   out: string,
 *   lines: (string | null)[]
 * } | {
 *   ok: false,
 *   code: number | null,
 *   error: string | Error
 * }}
 */
export function $(command, opts = { timeout: 60 * 10, quiet: true, silent: false }) {
  const spaced = command.split(' ');
  const result = spawnSync(spaced[0], spaced.slice(1), {
    encoding: 'utf8',
    timeout: 1_000 * (opts.timeout ?? 60 * 10),
  });
  if (result.status != 0) {
    const errMsg = result.error ?? result.stdout + '\n' + result.stderr;
    if (!opts.silent) console.log(errMsg);
    return {
      ok: false,
      code: result.status,
      error: errMsg,
    };
  }
  if (!opts.quiet && !opts.silent) console.log(result.stdout);
  return { ok: true, code: result.status, out: result.stdout, lines: result.output };
}

/**
 * Creates the Remark parser with same settings as in `remarkConfig` inside `package.json`.
 */
export async function initMdxParser() {
  const remarkConfig = (await import(join('..', '.remarkrc.mjs'))).default;
  return remark().use(remarkConfig);
}

/**
 * Checks whether the .mdx page has (uses) a `<Stub>` React component
 * by parsing the contents of the `filepath` with the MDX `parser`
 * and exploring the resulting tree.
 *
 * @param parser {*} initialized Remark parser with MDX support enabled
 * @param filepath {string} relative path to the MDX file
 * @returns {boolean}
 */
export function hasStub(parser, filepath) {
  if (!filepath.endsWith('mdx')) {
    return false;
  }
  const file = readFileSync(filepath, { encoding: 'utf8' });
  if (!file.includes('<Stub')) return false;
  const parsed = parser.parse(file);
  let res = false;
  visitParents(parsed, 'mdxJsxFlowElement', (node) => {
    if (node.name === 'Stub') {
      res = true;
    }
  });
  return res;
}

/**
 * List existing regular files tracked by Git or untracked and unignored.
 * Run from the repository root to get repository-relative paths.
 * @param [dir] {string}
 * @returns {string[]}
 */
export function getRepoFiles(dir = '.') {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate', '--', dir],
    { encoding: 'utf8' },
  )
    .split('\0')
    .filter((file) => file && lstatSync(file, { throwIfNoEntry: false })?.isFile());
}

/**
 * Return the supplied paths that Git would ignore as untracked files.
 * @param paths {string[]} Repository-relative paths
 * @returns {Set<string>}
 */
export function getIgnoredPaths(paths) {
  if (paths.length === 0) return new Set();
  const { status, stdout, stderr, error } = spawnSync('git', ['check-ignore', '--stdin', '-z'], {
    input: paths.join('\0') + '\0',
    encoding: 'utf8',
  });
  // Git exits with 1 when none of the paths are ignored.
  if (status !== 0 && status !== 1) throw error ?? new Error(stderr);
  return new Set(stdout.split('\0').filter(Boolean));
}

/**
 * Resolve a content page's public route, accounting for route groups and sibling index pages.
 * @param file {string} Repository-relative Markdown path under content/
 * @param files {ReadonlySet<string>} Existing repository-relative paths
 * @returns {string}
 */
export function getContentRoute(file, files) {
  const route = file
    .slice('content/'.length)
    .replace(/\.mdx?$/i, '')
    .split('/')
    .filter((part) => !/^\(.+\)$/.test(part))
    .join('/');
  if (route === 'index') return '/';
  if (route.endsWith('/index')) {
    const parent = route.slice(0, -'/index'.length);
    if (!files.has(`content/${parent}.md`) && !files.has(`content/${parent}.mdx`))
      return `/${parent}`;
  }
  return `/${route}`;
}

/** @param files {string[]} */
export function getContentFiles(files) {
  /** @type {import('fumadocs-core/source').VirtualFile[]} */
  const pages = [];
  /** @type {string[]} */
  const metadata = [];
  for (const file of files) {
    if (!file.startsWith('content/')) continue;
    const path = file.slice('content/'.length);
    if (/\.mdx?$/i.test(path)) pages.push({ type: 'page', path, data: {} });
    else if (file.endsWith('/meta.json')) metadata.push(path);
  }
  return { pages, metadata };
}

/** @param files {import('fumadocs-core/source').VirtualFile[]} */
export function loadContent(files) {
  try {
    return loader({ baseUrl: '/', source: { files }, pageTree: { generateFallback: false } });
  } catch (error) {
    const pages = files.filter((file) => file.type === 'page');
    const index = /(?:^|\/)index\.mdx?$/i;
    pages.sort((a, b) => Number(index.test(a.path)) - Number(index.test(b.path)));
    const url = createGetUrl('/');
    const routes = new Map();
    for (const { path } of pages) {
      const slugs = getSlugs(path);
      let route = url(slugs);
      if (index.test(path) && routes.has(route)) route = url([...slugs, 'index']);
      const paths = routes.get(route) ?? [];
      paths.push('content/' + path);
      routes.set(route, paths);
    }
    const errors = [error instanceof Error ? error.message : String(error)];
    for (const [route, paths] of routes) {
      if (paths.length > 1) errors.push(`${route} → ${paths.join(', ')}`);
    }
    throw new Error(errors.join('\n'));
  }
}

/**
 * Get vercel.json contents as an object.
 *
 * @returns {Readonly<DocsConfig>}
 */
export function getConfig() {
  return Object.freeze(JSON.parse(readFileSync('./vercel.json', 'utf8')));
}

/**
 * Write vercel.json-representing object into vercel.json file.
 *
 * @param {Readonly<DocsConfig>} config
 */
export function writeConfig(config) {
  const docsJsonUrl = new URL('../vercel.json', import.meta.url);
  writeFileSync(docsJsonUrl, JSON.stringify(config, null, 2) + '\n', 'utf8');
}

/**
 * Get redirect objects from the vercel.json configuration.
 *
 * @typedef {{
 *   source: string;
 *   destination: string;
 *   permanent?: boolean | undefined
 * }} Redirect
 * @param config {DocsConfig}
 * @returns {Redirect[]}
 */
export function getRedirects(config) {
  if (!config.redirects) {
    return [];
  }
  return config.redirects;
}

/**
 * Get redirect objects from the vercel.json configuration as a Set.
 *
 * @param config {DocsConfig}
 * @returns {ReadonlySet<Redirect>}
 */
export function getRedirectsSet(config) {
  return Object.freeze(new Set(getRedirects(config)));
}

const redirectSegment = /^:([A-Za-z]\w*)(?:\(([\w-]+(?:\|[\w-]+)*)\)|\(\.\+\)|\*)?$/;

/**
 * Validate parameter references and expand literal alternatives in source order.
 * @param {Redirect[]} redirects
 * @returns {Redirect[]}
 */
export function expandRedirects(redirects) {
  /** @type {Redirect[]} */
  const expanded = [];
  for (const redirect of redirects) {
    const { source, destination } = redirect;
    if (/\s/.test(source) || /\s/.test(destination)) {
      throw new Error(`Whitespace in redirect: ${source} → ${destination}`);
    }
    if (!source.includes('/:') && !/:[A-Za-z]/.test(destination)) {
      expanded.push(redirect);
      continue;
    }

    /** @type {Set<string>} */
    const names = new Set();
    let variants = [redirect];
    for (const segment of source.split('/')) {
      if (!segment.startsWith(':')) continue;
      const match = redirectSegment.exec(segment);
      if (!match) throw new Error(`Unsupported segment "${segment}" in ${source}`);
      const [, name, choices] = match;
      if (names.has(name)) throw new Error(`Duplicate parameter :${name} in ${source}`);
      names.add(name);
      if (!choices) continue;

      const reference = new RegExp(`:${name}\\b`);
      const values = choices.split('|');
      const next = [];
      for (const variant of variants) {
        for (const value of values) {
          next.push({
            ...variant,
            source: variant.source.replace(segment, value),
            destination: variant.destination.replace(reference, value),
          });
        }
      }
      variants = next;
    }

    for (const [, name] of destination.matchAll(/:([A-Za-z]\w*)/g)) {
      if (!names.delete(name)) {
        throw new Error(`Unknown or repeated :${name} in ${source} → ${destination}`);
      }
    }
    expanded.push(...variants);
  }
  return expanded;
}

/**
 * Resolve a concrete path against an expanded redirect.
 * @param {Redirect} redirect
 * @param {string} path
 * @returns {string | undefined}
 */
export function matchRedirect({ source, destination }, path) {
  if (!source.includes('/:')) return source === path ? destination : undefined;

  const pattern = source
    .split('/')
    .slice(1)
    .map((segment) => {
      const name = redirectSegment.exec(segment)?.[1];
      if (!name) return '/' + segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (segment.endsWith('*')) return `(?:/(?<${name}>.*))?`;
      return `/(?<${name}>${segment.endsWith('(.+)') ? '.+' : '[^/]+'})`;
    });
  const params = new RegExp(`^${pattern.join('')}$`).exec(path)?.groups;
  if (!params) return undefined;
  const resolved = destination.replace(/(\/?):([A-Za-z]\w*)\*?/g, (_, slash, name) =>
    params[name] ? slash + params[name] : '',
  );
  return resolved || '/';
}
