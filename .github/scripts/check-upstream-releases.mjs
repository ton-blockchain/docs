import { globSync, readFileSync } from 'node:fs';
import { parseArgs, parseEnv } from 'node:util';

const docs = 'ton-blockchain/docs';
const label = 'upstream-release';
const bot = 'github-actions[bot]';

function version(tag) {
  const match = typeof tag === 'string' && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag);
  if (!match) throw new Error('Expected a stable version in the form v1.2.3 or 1.2.3');
  const [, major, minor] = match;
  return { tag, major: BigInt(major), minor: BigInt(minor), line: `${major}.${minor}` };
}

function newer(a, b) {
  return a.major > b.major || (a.major === b.major && a.minor > b.minor);
}

export function parseTools(source) {
  const vars = parseEnv(source);
  const tools = [];
  for (const [key, value] of Object.entries(vars)) {
    if (key.endsWith('_repo') && !Object.hasOwn(vars, key.replace(/_repo$/, '_version'))) {
      throw new Error(`Missing version for ${key}`);
    }
    if (!key.endsWith('_version')) continue;
    const repoKey = key.replace(/_version$/, '_repo');
    const repo = vars[repoKey];
    if (!/^[a-z][a-z0-9_]*_version$/.test(key) || !/^[\w-]+\/[\w-][\w.-]*$/.test(repo)) {
      throw new Error(`Invalid ${key} or missing/invalid ${repoKey}`);
    }
    if (tools.some((tool) => tool.repo.toLowerCase() === repo.toLowerCase())) {
      throw new Error(`Duplicate repository: ${repo}`);
    }
    try {
      tools.push({ key, repo, current: version(value) });
    } catch (error) {
      throw new Error(`${key}: ${error.message}`);
    }
  }
  if (!tools.length) throw new Error('No tools configured in .variables');
  return tools;
}

export function affectedPages({ key, repo }, pages) {
  const placeholder = new RegExp(String.raw`(?<!\$)\{\{\s*${key}\s*\}\}`);
  const link = new RegExp(
    String.raw`https://github\.com/${repo.replaceAll('.', '\\.')}(?![\w.-])`,
    'i',
  );
  return pages
    .filter(({ text }) => placeholder.test(text.replaceAll('\\{', '{')) || link.test(text))
    .map(({ path }) => `- [\`${path}\`](https://github.com/${docs}/blob/HEAD/${encodeURI(path)})`);
}

function notification(tool, latest, pages, issue) {
  const { current, repo } = tool;
  const name = repo.split('/')[1];
  const kind = latest.major > current.major ? 'major' : 'minor';
  const lines = [
    `<!-- ${label}:${repo}:${latest.line} -->`,
    `A new ${kind} release is available.`,
    '',
    `- Documented version — \`${current.tag}\``,
    `- Upstream version — \`${latest.tag}\``,
    `- [Release notes](https://github.com/${repo}/releases/tag/${latest.tag})`,
  ];
  if (issue) return { body: lines.join('\n') };

  const links = affectedPages(tool, pages);
  if (links.length) {
    lines.push(
      '',
      '**Potentially affected pages**',
      '',
      'These pages mention the version variable or link to the upstream repository. Other pages may also depend on this tool.',
      '',
      ...links,
    );
  }
  lines.push(
    '',
    '**Review checklist**',
    '',
    '- [ ] Review upstream changes for documentation impact.',
    '- [ ] Verify affected commands, examples, and configuration options.',
    '- [ ] Update checksums and source citations where applicable.',
    '- [ ] Update \`.variables\`.',
  );
  return {
    title: `Update ${name} documentation to ${latest.tag}`,
    labels: [label],
    assignees: ['novusnota'],
    body: lines.join('\n'),
  };
}

function github(token, request) {
  return async (path, body) => {
    const response = await request(`https://api.github.com/repos/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`GitHub ${path}: HTTP ${response.status}`);
    return response.json();
  };
}

async function list(api, path) {
  const items = [];
  for (let page = 1; ; page++) {
    const data = await api(
      `${docs}/${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`,
    );
    if (!Array.isArray(data) || !data.every((item) => item && typeof item === 'object')) {
      throw new Error(`Invalid GitHub list: ${path}`);
    }
    items.push(...data);
    if (data.length < 100) return items;
  }
}

function reported(item, repo) {
  if (item.user === null || item.body === null) return;
  if (typeof item.user?.login !== 'string' || typeof item.body !== 'string') {
    throw new Error('Invalid GitHub issue or comment');
  }
  if (item.user.login !== bot) return;
  const marker = /<!-- upstream-release:([\w./-]+):(\d+\.\d+) -->/.exec(item.body);
  if (marker && marker[1].toLowerCase() === repo.toLowerCase()) return version(`${marker[2]}.0`);
}

async function priorReports(api, issues, repo, latest) {
  let open;
  for (const issue of issues) {
    if (issue.pull_request) continue;
    const first = reported(issue, repo);
    if (!first) continue;
    if (!Number.isSafeInteger(issue.number) || !['open', 'closed'].includes(issue.state)) {
      throw new Error('Invalid tracking issue');
    }
    if (!newer(latest, first)) return { skip: true };
    if (issue.state === 'open') open = issue.number;
    if (issue.comments === 0) continue;
    const comments = await list(api, `issues/${issue.number}/comments`);
    for (const comment of comments) {
      const previous = reported(comment, repo);
      if (previous && !newer(latest, previous)) return { skip: true };
    }
  }
  return { open };
}

export async function checkReleases({
  tools,
  pages,
  token,
  apply = false,
  request = fetch,
  log = console.log,
}) {
  const api = github(token, request);
  const errors = [];
  let issues;
  let labelReady = false;
  for (const tool of tools) {
    try {
      const release = await api(`${tool.repo}/releases/latest`);
      if (release.draft !== false || release.prerelease !== false) {
        throw new Error('Expected a published stable GitHub release');
      }
      const latest = version(release.tag_name);
      if (!newer(latest, tool.current)) {
        log(`${tool.repo}: up to date (${latest.tag})`);
        continue;
      }

      issues ??= await list(api, `issues?state=all&creator=${encodeURIComponent(bot)}`);
      const { skip, open } = await priorReports(api, issues, tool.repo, latest);
      if (skip) {
        log(`${tool.repo}: already reported ${latest.line}`);
        continue;
      }
      const data = notification(tool, latest, pages, open);
      const path = open ? `issues/${open}/comments` : 'issues';
      if (!apply) {
        log(`Dry run: POST ${path}\n${data.title ?? tool.repo}\n${data.body}`);
        continue;
      }
      if (!open && !labelReady) {
        const labels = await list(api, 'labels');
        if (labels.some((item) => typeof item.name !== 'string'))
          throw new Error('Invalid GitHub label');
        if (!labels.some((item) => item.name === label)) {
          const created = await api(`${docs}/labels`, { name: label, color: '0e8a16' });
          if (created.name !== label) throw new Error('Unexpected GitHub label response');
        }
        labelReady = true;
      }
      const result = await api(`${docs}/${path}`, data);
      if (!Number.isSafeInteger(result.id) || (!open && !Number.isSafeInteger(result.number))) {
        throw new Error('Unexpected GitHub write response');
      }
      log(`${tool.repo}: reported ${latest.line} in issue #${open ?? result.number}`);
    } catch (error) {
      errors.push(`${tool.repo}: ${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { apply: { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
  });
  const token = process.env.GITHUB_TOKEN;
  if (values.apply && (values['dry-run'] || !token || process.env.GITHUB_REPOSITORY !== docs)) {
    throw new Error('--apply requires the upstream workflow and a token, without --dry-run');
  }
  const tools = parseTools(readFileSync('.variables', 'utf8'));
  const pages = globSync('content/**/*.mdx')
    .sort()
    .map((path) => ({ path, text: readFileSync(path, 'utf8') }));
  await checkReleases({ tools, pages, token, apply: values.apply });
}
