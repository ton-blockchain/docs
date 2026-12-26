import path from 'node:path';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { GeneratedPageProps } from 'fumadocs-openapi';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { getPageImage, getPageMarkdownUrl, source } from '@/lib/source';
import { openapi } from '@/lib/openapi';
import { openapiInputs } from '@/lib/openapi-inputs.mjs';
import { gitConfig, isIndexable } from '@/lib/shared';
import OpenAPIPageClient from '@/components/api-page.client';
import { getMDXComponents } from '@/components/mdx';
import { MDXLink } from '@/components/mdx/link';
import { LLMCopyButton, ViewOptions } from '@/components/mdx/page-actions';
import { ScrollTop } from '@/components/ui/scroll-top';

export const dynamic = 'force-static';
export const dynamicParams = false;
export const revalidate = false;

const localSkippedPagePaths = new Set([
  'foundations/whitepapers/catchain.mdx',
  'foundations/whitepapers/tblkch.mdx',
  'foundations/whitepapers/ton.mdx',
  'foundations/whitepapers/tvm.mdx',
  'languages/fift/whitepaper.mdx',
  'tvm/instructions.mdx',
]);

function shouldSkipLocalPage(path: string) {
  return process.env.NEXT_BUILD_TYPE === 'local' && localSkippedPagePaths.has(path);
}

function renderInlineCode(title: string) {
  return title.split(/(`[^`\n]+`)/g).map((part, index) =>
    /^`[^`\n]+`$/.test(part) ? (
      <code
        key={index}
        className="rounded border border-fd-border bg-fd-muted px-1 py-0.5 font-mono font-normal"
        // text-[0.85em]
      >
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

export default async function Page(props: PageProps<'/[...slug]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);

  if (!page) notFound();
  if (page.data.url) {
    // TODO: consider using `redirect()` from next/navigation
    //       redirect from / pages to /overview pages
    return (
      <>
        <meta httpEquiv="refresh" content={`0; url=${page.data.url}`} />
        <meta name="robots" content="noindex, follow" />
        <DocsPage toc={[]}>
          <DocsTitle>{renderInlineCode(page.data.title)}</DocsTitle>
          <DocsBody>
            <p>
              Redirecting to <a href={page.data.url}>{page.data.url}</a>…
            </p>
          </DocsBody>
        </DocsPage>
      </>
    );
  }

  if (shouldSkipLocalPage(page.path)) {
    return (
      <DocsPage toc={[]} full={page.data.full}>
        <DocsTitle>{renderInlineCode(page.data.title)}</DocsTitle>
        <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
        <DocsBody>
          <p>
            This large reference page is skipped in local builds to avoid compiling an oversized MDX
            module.
          </p>
        </DocsBody>
      </DocsPage>
    );
  }

  const { body: MDX, toc } = await page.data.load();
  const markdownUrl = getPageMarkdownUrl(page).url;
  const sourcePath = page.data._openapi
    ? path
        .relative(process.cwd(), openapiInputs[page.slugs[1] as keyof typeof openapiInputs])
        .replaceAll('\\', '/')
    : `content/${page.path}`;
  const preloadedOpenAPIPage = page.data._openapi
    ? async (props: GeneratedPageProps) => (
        <OpenAPIPageClient {...await openapi.preloadOpenAPIPage(page)} {...props} />
      )
    : undefined;

  return (
    <DocsPage
      toc={toc}
      full={page.data.full || toc.length === 0}
      tableOfContentPopover={{
        enabled: page.data.full ? false : undefined,
        style: 'clerk',
      }}
      tableOfContent={{
        style: 'clerk',
        footer: (
          <div className="my-0 space-y-3">
            <ScrollTop />
          </div>
        ),
      }}
      breadcrumb={{
        // NOTE: breadcrumbs do not make much sense with a tab bar on top
        enabled: false,
        includeSeparator: true,
      }}
    >
      <DocsTitle>{renderInlineCode(page.data.title)}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      {page.slugs.includes('whitepapers') ? (
        <></>
      ) : (
        <div className="flex flex-row flex-wrap gap-2 items-center border-b pb-6">
          <LLMCopyButton markdownUrl={markdownUrl} />
          <ViewOptions
            markdownUrl={markdownUrl}
            githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/${sourcePath}`}
          />
        </div>
      )}
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows linking to other pages with relative file paths
            a: createRelativeLink(source, page, MDXLink),
            ...(page.data._openapi
              ? {
                  APIPage: preloadedOpenAPIPage,
                  OpenAPIPage: preloadedOpenAPIPage,
                }
              : {}),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<'/[...slug]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const image = getPageImage(page);
  const md = getPageMarkdownUrl(page);
  return {
    title: page.data.title.replace(/`/g, ''),
    description: page.data.description,
    metadataBase: process.env.NEXT_PUBLIC_BASE_URL,
    robots: { index: isIndexable && !page.data.url },
    alternates: {
      ...(page.data.url ? {} : { canonical: page.url }),
      types: {
        'text/markdown': md.url,
      },
    },
    openGraph: {
      title: page.data.title.replace(/`/g, ''),
      ...(page.data.description ? { description: page.data.description } : {}),
      url: page.url,
      type: 'article',
      images: {
        url: image.url,
        width: 1200,
        height: 630,
        alt: page.data.title.replace(/`/g, ''),
      },
    },
    twitter: {
      card: 'summary_large_image',
      title: page.data.title.replace(/`/g, ''),
      ...(page.data.description ? { description: page.data.description } : {}),
      images: image.url,
    },
  };
}
