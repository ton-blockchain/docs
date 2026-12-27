import { readFileSync } from 'node:fs';
import { defineConfig, defineDocs } from 'fumadocs-mdx/config';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import {
  rehypeCodeDefaultOptions,
  remarkMdxMermaid,
  remarkMdxFiles,
  remarkGfm,
  remarkSteps,
} from 'fumadocs-core/mdx-plugins';
import { z } from 'zod';
import {
  transformerMetaHighlight,
  transformerMetaWordHighlight,
  transformerNotationDiff,
  transformerNotationFocus,
  transformerNotationHighlight,
  transformerNotationWordHighlight,
  transformerRenderIndentGuides,
} from '@shikijs/transformers';
import type { Root } from 'mdast';
import { toString } from 'mdast-util-to-string';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import type { LanguageInput } from 'shiki';
import stringWidth from 'string-width';
import { visitParents } from 'unist-util-visit-parents';
import { remarkDocsVariables } from './src/lib/remark-docs-variables';
import fiftGrammar from './src/grammars/fift.tmLanguage.json';
import funcGrammar from './src/grammars/func.tmLanguage.json';
import mytonctrlGrammar from './src/grammars/mytonctrl.tmLanguage.json';
import tasmGrammar from './src/grammars/tasm.tmLanguage.json';
import tlbGrammar from './src/grammars/tlb.tmLanguage.json';
import tolkGrammar from './src/grammars/tolk.tmLanguage.json';
import tonStorageGrammar from './src/grammars/ton-storage.tmLanguage.json';

export type Glossary = Record<string, { term: string; definition: string }>;

/** See: https://fumadocs.dev/docs/mdx/collections */
export const docs = defineDocs({
  dir: 'content',
  docs: {
    schema: pageSchema
      .extend({
        sidebarTitle: z.string().optional(),
        pageKind: z
          .enum(['overview', 'explanation', 'tutorial', 'how-to', 'reference', 'changelog'])
          .optional()
          .transform((kind) => kind ?? 'unknown'),
        /** An additional badge next to the page name in the sidebar tree */
        tag: z.string().optional(),
        /** Special pages that are included in the navigation,
            yet redirect immediately to the given external URL */
        url: z.httpUrl().optional(),
        /** Excludes the page only from docs-wide search index and jump-to results,
            while keeping it in LLM-generated pages and available for the external
            search engine crawlers.

            NOTE: consider renaming to `unlisted` or somesuch */
        noindex: z.coerce.boolean().default(false),
      })
      .transform((frontmatter) => ({
        ...frontmatter,
        // NOTE: A tag or url must not be used with an openapi specified in the frontmatter
        ...(frontmatter._openapi ? { tag: undefined, url: undefined } : {}),
      })),
    postprocess: {
      includeProcessedMarkdown: true,
      valueToExport: ['glossary'],
    },
    async: true,
  },
  meta: {
    schema: metaSchema.extend({
      tag: z.string().optional(),
    }),
  },
});

export default defineConfig({
  mdxOptions: {
    // NOTE: rehypeCode automatically adds an icon based on the language meta string.
    //       yet, we need to add an explicit `icon` override, that would replace itself with
    //       the prefix of an Icon component to the tab/title text, which then will be rendered by mdx
    // remarkCodeTabOptions: {
    //   parseMdx: true,
    // },
    rehypeCodeOptions: {
      themes: {
        light: 'one-light',
        dark: 'dark-plus', // one-dark-pro is an alternative option
      },
      icon: {
        extend: {
          tolk: readFileSync('./public/logo/ton-gray.svg', 'utf8'),
        },
        // NOTE: by default, `lang` is the icon name, and `shortcuts` option allows the `lang` meta name map onto its icon name override.
        // TODO: come up with overrides based on the `icon` meta, might require "swizzling" the CodeBlock component.
        //       the override might place the icon as an MDX inside the title yet disable the default icon attribution.
        //       alternatively, make the override go into the table directly.
      },
      lazy: process.env.NEXT_BUILD_TYPE === 'local' ? true : false,
      langs: [
        'console',
        'cpp',
        'd',
        'diff',
        'http',
        'ini',
        'json',
        'jsonc',
        'js',
        'jsx',
        'go',
        'mdx',
        'html',
        'swift',
        'kotlin',
        'python',
        'rust',
        'shellscript',
        'sql',
        'powershell',
        'ts',
        'tsx',
        'yaml',
        ...([
          fiftGrammar,
          funcGrammar,
          tlbGrammar,
          tolkGrammar,
          tasmGrammar,
          mytonctrlGrammar,
          tonStorageGrammar,
        ] as unknown as LanguageInput[]),
      ],
      langAlias: {
        tact: 'text',
        asm: 'tasm',
        md: 'mdx',
        tl: 'tlb',
        env: 'ini',
        circom: 'cpp',
        boc: 'text',
      },
      transformers: [
        ...(rehypeCodeDefaultOptions.transformers ?? []),
        transformerRenderIndentGuides({ indent: 2 }),
        transformerMetaHighlight(),
        transformerMetaWordHighlight(),
        transformerNotationHighlight({ matchAlgorithm: 'v3' }),
        transformerNotationWordHighlight({ matchAlgorithm: 'v3' }),
        transformerNotationDiff({ matchAlgorithm: 'v3' }),
        transformerNotationFocus({ matchAlgorithm: 'v3' }),
      ],
    },
    remarkPlugins: (v) => [
      // NOTE: pre-processing the {{}} variable versions of things,
      //       which should be placed before default plugins!
      remarkDocsVariables,
      // NOTE: `title=` → `tab=` meta pre-processing in CodeGroup components,
      //       which should be placed before default plugins!
      function remarkCodeGroup() {
        return (tree) => {
          visitParents(tree, (node: any) => {
            if (node.type !== 'mdxJsxFlowElement' || node.name !== 'CodeGroup') return;
            for (const child of node.children) {
              if (child.type === 'code' && child.meta) {
                child.meta = child.meta.replace(/\btitle=/, 'tab=');
              }
            }
          });
        };
      },
      // NOTE: sourcing `items[]` in Tabs components based on values in child Tab components,
      //       which should be placed before default plugins!
      function remarkTabs() {
        return (tree) => {
          visitParents(tree, (node: any) => {
            if (node.type !== 'mdxJsxFlowElement' || node.name !== 'Tabs') return;
            let vals = [];
            for (const child of node.children) {
              if (child.type !== 'mdxJsxFlowElement' || child.name !== 'Tab') continue;
              const valueAttr = (child.attributes || []).find(
                // @ts-ignore
                (attr) => attr.type === 'mdxJsxAttribute' && attr.name === 'value',
              );
              if (!valueAttr || !valueAttr.value) continue;
              vals.push(valueAttr.value);
            }
            if (vals.length === 0) return;
            if (!node.attributes) node.attributes = [];
            const existing = node.attributes.findIndex(
              // @ts-ignore
              (attr) => attr.type === 'mdxJsxAttribute' && attr.name === 'items',
            );
            if (existing !== -1) return;
            node.attributes.push({
              type: 'mdxJsxAttribute',
              name: 'items',
              value: {
                type: 'mdxJsxAttributeValueExpression',
                value: `[${vals.map((v) => JSON.stringify(v)).join(', ')}]`,
                data: {
                  estree: {
                    type: 'Program',
                    body: [
                      {
                        type: 'ExpressionStatement',
                        expression: {
                          type: 'ArrayExpression',
                          elements: vals.map((v) => ({
                            type: 'Literal',
                            value: v,
                            raw: JSON.stringify(v),
                          })),
                        },
                      },
                    ],
                    sourceType: 'module',
                  },
                },
              },
            });
          });
        };
      },
      // Default Fumadocs remark plugins
      ...v,
      // Additional plugins
      remarkMath,
      [
        remarkGfm,
        {
          singleTilde: false,
          stringLength: stringWidth,
        },
      ],
      remarkMdxMermaid,
      remarkMdxFiles,
      remarkSteps,
      function remarkParam() {
        return (tree: Root, file) => {
          const fields = new Set<string>();
          const anchors = new Set<string>();
          visitParents(tree, (node) => {
            if (node.type === 'heading') {
              const id = node.data?.hProperties?.id;
              if (typeof id === 'string') anchors.add(id);
            }
            if (node.type !== 'mdxJsxFlowElement' && node.type !== 'mdxJsxTextElement') return;
            const attr = (key: string) =>
              node.attributes.find((a) => a.type === 'mdxJsxAttribute' && a.name === key);
            const explicit = attr('id');
            const id = explicit?.type === 'mdxJsxAttribute' ? explicit.value : undefined;
            if (node.name !== 'Param') {
              if (typeof id === 'string') anchors.add(id);
              return;
            }
            if (node.type !== 'mdxJsxFlowElement')
              file.fail('Use Param as a standalone block.', node);
            const label = attr('name');
            const name = label?.type === 'mdxJsxAttribute' ? label.value : undefined;
            if (typeof name !== 'string' || !name.trim())
              return file.fail('Param needs a name.', node);
            const slug = explicit
              ? id
              : name
                  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
                  .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-|-$/g, '');
            if (typeof slug !== 'string' || !slug || /[\s#]/.test(slug)) {
              return file.fail('Give this Param a nonempty id without spaces or #.', node);
            }
            if (fields.has(slug)) file.fail(`Duplicate Param #${slug}. Set a distinct id.`, node);
            fields.add(slug);
            if (!explicit)
              node.attributes.push({ type: 'mdxJsxAttribute', name: 'id', value: slug });
          });
          for (const id of fields) {
            if (anchors.has(id))
              file.fail(`Param #${id} conflicts with another anchor. Set a distinct id.`);
          }
        };
      },
      function remarkGlossary() {
        return (tree: Root, file) => {
          if (file.stem !== 'glossary') return;
          const entries: Glossary = {};
          let heading;
          for (const node of tree.children) {
            if (node.type === 'heading') heading = node.depth === 3 ? node : undefined;
            if (!heading || node.type !== 'paragraph') continue;
            const id = heading.data?.hProperties?.id;
            if (typeof id === 'string') {
              entries['#' + id] = { term: toString(heading), definition: toString(node) };
            }
            heading = undefined;
          }
          file.data.glossary = entries;
        };
      },
      function remarkRemoveMdxComments() {
        return (tree: any) => {
          function process(node: any) {
            if (!Array.isArray(node.children)) return;
            node.children = node.children.filter((child: any) => {
              const isExpression =
                child.type === 'mdxFlowExpression' || child.type === 'mdxTextExpression';
              return !(isExpression && /^\s*\/\*[\s\S]*\*\/\s*$/.test(child.value));
            });
            for (const child of node.children) process(child);
          }
          process(tree);
        };
      },
    ],
    rehypePlugins: (v) => [
      // NOTE: KaTeX support should be placed before everything else!
      rehypeKatex,
      ...v,
      // Add heading aliases after Fumadocs has generated the ToC.
      function rehypeHeadingAliases() {
        const paths = ['content/foundations/config.mdx'];
        return (tree, file) => {
          const filePath = String(file.path).replaceAll('\\', '/');
          if (!paths.some((path) => filePath === path || filePath.endsWith(`/${path}`))) return;

          const ids = new Set<string>();
          visitParents(tree, (node: any) => {
            const id =
              node.properties?.id ??
              node.attributes?.find((attribute: any) => attribute.name === 'id')?.value;
            if (typeof id === 'string') ids.add(id);
          });

          visitParents(tree, (node: any) => {
            if (node.type !== 'element' || node.tagName !== 'h2') return;

            const id = node.properties?.id;
            if (typeof id !== 'string' || !/^\d+(?:-and-\d+)+$/.test(id)) return;

            const aliases = id.split('-and-');
            for (const alias of aliases) {
              if (ids.has(alias)) {
                file.fail(
                  `Heading alias #${alias} from #${id} conflicts with an existing ID`,
                  node,
                );
              }
              ids.add(alias);
            }

            node.properties.className = [node.properties.className, 'relative']
              .flat()
              .filter(Boolean);
            node.children.unshift(
              ...aliases.map((alias) => ({
                type: 'element',
                tagName: 'span',
                properties: {
                  id: alias,
                  className: ['absolute', 'start-0', 'top-0', 'scroll-m-28'],
                },
                children: [],
              })),
            );
          });
        };
      },
    ],
  },
  // See: https://github.com/fuma-nama/fumapress/blob/dev/apps/docs/press.config.tsx
  // See: https://github.com/fuma-nama/fumapress/tree/dev/packages/core/src/plugins
  // The following plugins are unavailable in Fumadocs directly
  plugins: [
    // takumiPlugin(), // NOTE: consider using it over Next.js's OG generation iff there's some reason to do so
    // imagePlugin({ formats: ["image/webp", "image/png"] }), // NOTE: optimize images in each PR in its CI
    // linkValidationPlugin(), // NOTE: it is very shallow and we require much more checks
    // mcpPlugin(), // NOTE: llms.txt + skill files are better, because MCP are not always picked up from the context
  ],
});
