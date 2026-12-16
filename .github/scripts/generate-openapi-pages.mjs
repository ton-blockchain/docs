// @ts-check

import path from 'node:path';
import { generateFiles } from 'fumadocs-openapi';
import { createOpenAPI } from 'fumadocs-openapi/server';

/** @import { Config, OperationOutput, OutputFile } from 'fumadocs-openapi' */

const methodSuffix = /\s*\((?:GET|POST)\)\s*$/;

/**
 * @type {Omit<Config, 'input' | 'output'>}
 */
const commonConfig = {
  frontmatter: (title) => ({
    noindex: true,
    sidebarTitle: title.replace(methodSuffix, ''),
  }),
  includeDescription: true,
  addGeneratedComment: true,
  beforeWrite: (files) => files.forEach((file) => (file.content += '\n')),
};

/**
 * @param name {string}
 */
const commonNameTransform = (name) =>
  name
    .toLocaleLowerCase()
    .replace(/[^a-z0-9\s\-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');

const genV2 = async () =>
  await generateFiles({
    ...commonConfig,
    input: createOpenAPI({
      // NOTE: Key here must match the one used in .github/scripts/generate-openapi-pages.mjs
      input: {
        v2: path.resolve('./content/api/v2.json'),
      },
    }),
    output: path.resolve('./content/api/v2'),
    per: 'operation',
    groupBy: 'tag',
    name: (path) => commonNameTransform(path.info.title),
  });

const genV3 = async () =>
  await generateFiles({
    ...commonConfig,
    input: createOpenAPI({
      // NOTE: Key here must match the one used in .github/scripts/generate-openapi-pages.mjs
      input: {
        v3: path.resolve('./content/api/v3.yaml'),
      },
    }),
    output: path.resolve('./content/api/v3'),
    per: 'operation',
    groupBy: 'tag',
    name: (path) => commonNameTransform(path.info.title),
  });

const genEmulate = async () =>
  await generateFiles({
    ...commonConfig,
    input: createOpenAPI({
      input: {
        emulate: path.resolve('./content/api/emulate.json'),
      },
    }),
    output: path.resolve('./content/api/emulate'),
    per: 'operation',
    groupBy: 'tag',
    name: (path) => commonNameTransform(path.info.title),
  });

await genV2();
await genV3();
await genEmulate();
