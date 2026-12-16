import type { OpenAPIV3_2 as OAS } from 'fumadocs-openapi';
import { createOpenAPI, type OpenAPIPageData } from 'fumadocs-openapi/server';
import { openapiInputs, pageOptions } from './openapi-inputs.mjs';

type Spec = OAS.Document;
type ApiId = keyof typeof openapiInputs;
type Fields = Record<string, unknown>;

const references = new Map<ApiId, Promise<Map<string, OpenAPIPageData>>>();

function pointer(ref: string) {
  if (!ref.startsWith('#/')) throw new Error(`Unbundled reference: ${ref}`);
  return ref
    .slice(2)
    .split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function lookup(doc: Spec, ref: string) {
  let value: unknown = doc;
  for (const key of pointer(ref)) {
    if (!value || !Object.hasOwn(value, key)) throw new Error(`Missing reference: ${ref}`);
    value = (value as Fields)[key];
  }
  return value;
}

function resolve<T>(doc: Spec, item: T | OAS.ReferenceObject): T {
  return typeof item === 'object' && item && '$ref' in item
    ? (lookup(doc, item.$ref) as T)
    : (item as T);
}

export async function openAPIMarkdown(path: string, summary: boolean) {
  const id = path.split('/')[1] as ApiId;
  if (!Object.hasOwn(openapiInputs, id)) throw new Error(`Unknown OpenAPI document: ${path}`);
  if (!references.has(id)) {
    const api = createOpenAPI({ input: { [id]: openapiInputs[id] } });
    const pages = api
      .staticSource({ ...pageOptions(id), baseDir: `api/${id}` })
      .then(({ files }) => {
        const byPath = new Map<string, OpenAPIPageData>();
        for (const file of files) {
          if (file.type === 'page') byPath.set(file.path.replaceAll('\\', '/'), file.data);
        }
        return byPath;
      });
    references.set(id, pages);
  }
  const page = (await references.get(id)!).get(path);
  if (!page) throw new Error(`Missing OpenAPI reference: ${path}`);

  const { operations, webhooks } = page.getOpenAPIPageProps();
  const doc = page.getSchema().bundled;
  if (!doc.info) throw new Error(`Missing OpenAPI info: ${path}`);

  const item = operations?.[0] ?? webhooks?.[0];
  if (!item) throw new Error(`Empty OpenAPI reference: ${path}`);

  const webhook = 'name' in item;
  const route = webhook ? item.name : item.path;
  const kind = webhook ? 'webhooks' : 'paths';
  const entry = doc[kind]?.[route];
  if (!entry) throw new Error(`Missing OpenAPI path: ${route}`);

  const group = resolve<OAS.PathItemObject>(doc, entry);
  const method = item.method;
  const operation = group[method];
  if (!operation) throw new Error(`Missing ${method} for ${route}`);

  const lines = [
    `\`${method.toUpperCase()} ${webhook ? '<WEBHOOK_URL>' : route}\``,
    operation.description,
  ];
  if (summary) return { text: lines.join('\n\n') };
  const servers = operation.servers ?? group.servers ?? doc.servers;
  if (!webhook && servers)
    lines.push('Servers: ' + servers.map(({ url }) => `\`${url}\``).join(', '));

  const security = operation.security ?? doc.security;
  const schemes = Object.fromEntries(
    (security ?? []).flatMap((requirement) =>
      Object.keys(requirement).map((name) => [name, doc.components?.securitySchemes?.[name]]),
    ),
  );
  if (security?.length) {
    const choices = security.map((requirement) =>
      Object.keys(requirement)
        .map((name) => {
          const scheme = schemes[name];
          return scheme && 'type' in scheme && scheme.type === 'apiKey'
            ? `\`${scheme.name}\` (${scheme.in})`
            : name;
        })
        .join(' and '),
    );
    lines.push('## Authentication', choices.join(' or '));
    for (const scheme of Object.values(schemes)) {
      if (scheme && 'description' in scheme && scheme.description) lines.push(scheme.description);
    }
  }

  const parameters = [...(group.parameters ?? []), ...(operation.parameters ?? [])].map((param) =>
    resolve<OAS.ParameterObject>(doc, param),
  );
  for (const location of new Set(parameters.map((param) => param.in))) {
    const rows = parameters
      .filter((param) => param.in === location)
      .map((param) =>
        `- \`${param.name}\` (${param.required ? 'required' : 'optional'}) [#parameters.${location}.${param.name?.toLowerCase()}] ${param.description ?? ''}`.trimEnd(),
      );
    lines.push(
      `## ${location?.[0].toUpperCase()}${location?.slice(1)} parameters [#parameters-${location}]\n\n${rows.join('\n')}`,
    );
  }
  if (operation.requestBody) {
    const body = resolve<OAS.RequestBodyObject>(doc, operation.requestBody);
    lines.push(
      '## Request body [#request-body]',
      [Object.keys(body.content ?? {}).join(', '), body.required ? 'required' : 'optional'].join(
        ' — ',
      ),
    );
    if (body.description) lines.push(body.description);
  }
  lines.push('## Responses [#response-body]');
  for (const [status, response] of Object.entries(operation.responses ?? {})) {
    if (response)
      lines.push(
        `### ${status}\n\n${resolve<OAS.ResponseObject>(doc, response).description ?? ''}`.trimEnd(),
      );
  }

  const spec: Fields = {
    openapi: doc.openapi,
    info: { title: doc.info.title, version: doc.info.version },
    servers: webhook ? undefined : doc.servers,
    security: operation.security === undefined ? doc.security : undefined,
    [kind]: {
      [route]: { parameters: group.parameters, servers: group.servers, [method]: operation },
    },
    components: Object.keys(schemes).length ? { securitySchemes: schemes } : {},
  };

  // Keep pointers intact, including recursive schemas and bundled external models under x-ext.
  const seen = new Set<string>();
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key !== '$ref' || typeof child !== 'string') {
        visit(child);
        continue;
      }
      if (seen.has(child)) continue;
      seen.add(child);
      const target = lookup(doc, child);
      const keys = pointer(child);
      const name = keys.pop()!;
      let parent = spec;
      for (const part of keys) {
        if (!Object.hasOwn(parent, part)) parent[part] = Object.create(null);
        parent = parent[part] as Fields;
      }
      parent[name] = target;
      visit(target);
    }
  }

  visit(spec);
  return { text: lines.join('\n\n'), spec };
}
