import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import type { Root, RootContent } from 'mdast';
import { visitParents } from 'unist-util-visit-parents';
import type { VFile } from 'vfile';

const variables = parseEnv(readFileSync('.variables', 'utf8'));
const placeholder = /(?<!\$)\{\{\s*([a-z][a-z0-9_]*_version)\s*\}\}/g;
const expression = new RegExp(`^${placeholder.source}$`);

function expand(value: string, file: VFile) {
  return value.replace(placeholder, (_, name: string) => {
    const version = variables[name];
    if (!version) file.fail(`${file.path}: missing ${name} in .variables`);
    return version;
  });
}

export function remarkDocsVariables() {
  return (tree: Root, file: VFile) => {
    visitParents(tree, (node, parents) => {
      if (node.type === 'code' || node.type === 'inlineCode') {
        node.value = expand(node.value, file);
      } else if (node.type === 'link' || node.type === 'definition') {
        node.url = expand(node.url, file);
      } else if (node.type === 'mdxTextExpression' || node.type === 'mdxFlowExpression') {
        // MDX parses the outer braces of {{ name_version }} as an expression.
        const source = `{${node.value}}`;
        if (!expression.test(source)) return;
        const children: RootContent[] = parents.at(-1)!.children;
        const index = children.indexOf(node);
        const previous = children[index - 1];
        const escaped = previous?.type === 'text' && previous.value.endsWith('$');
        const text = { type: 'text' as const, value: escaped ? source : expand(source, file) };
        children[index] =
          node.type === 'mdxFlowExpression' ? { type: 'paragraph', children: [text] } : text;
      }
    });
  };
}
