import { parse, type DefaultTreeAdapterTypes as HTML } from 'parse5';

export const channels = [
  { handle: 'tonstatus', count: 1 },
  { handle: 'toncore', count: 2 },
] as const;

export type TelegramPost = ReturnType<typeof readPost>;

type Inline = { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string };

const trackingParam = /^(utm_.*|gclid|dclid|fbclid|msclkid)$/i;

function attribute(node: HTML.Element | undefined, name: string) {
  return node?.attrs.find((attr) => attr.name === name)?.value;
}

function httpsHref(node?: HTML.Element) {
  const href = attribute(node, 'href');
  if (!href?.startsWith('https://')) return;

  const url = URL.parse(href);
  if (!url) return;

  const keys = [...url.searchParams.keys()];
  if (!keys.some((key) => trackingParam.test(key))) return href;
  const params = url.search.slice(1).split('&').filter(Boolean);
  url.search = params.filter((_, i) => !trackingParam.test(keys[i])).join('&');
  return url.href;
}

function classes(node: HTML.Element) {
  return attribute(node, 'class')?.split(/\s+/) ?? [];
}

function* elements(root?: HTML.ParentNode): Generator<HTML.Element> {
  for (const child of root?.childNodes ?? []) {
    if (!('tagName' in child)) continue;
    yield child;
    if (child.childNodes.length) yield* elements(child);
  }
}

function content(node?: HTML.Element, style: Omit<Inline, 'text'> = {}): Inline[] {
  return (node?.childNodes ?? []).flatMap<Inline>((child) => {
    if ('value' in child) return { text: child.value, ...style };
    if (!('tagName' in child)) return [];

    const tag = child.tagName;
    if (tag === 'script' || tag === 'style') return [];
    if (tag === 'br') return { text: '\n' };
    if (tag === 'b' || tag === 'strong') return content(child, { ...style, bold: true });
    if (tag === 'i' || tag === 'em') return content(child, { ...style, italic: true });
    if (tag === 'code' || tag === 'pre') return content(child, { ...style, code: true });
    if (tag === 'a') return content(child, { ...style, href: httpsHref(child) });
    return content(child, style);
  });
}

function readPost(handle: string, id: number, message: HTML.Element, verified: boolean) {
  const fields = new Map<string, HTML.Element>();
  for (const node of elements(message)) {
    for (const name of classes(node)) {
      if (!fields.has(name)) fields.set(name, node);
    }
  }

  const text = (name: string) =>
    content(fields.get(name))
      .map((part) => part.text)
      .join('')
      .trim();
  const body = content(fields.get('tgme_widget_message_text'));
  const href = httpsHref(fields.get('tgme_widget_message_link_preview'));
  const dateLink = fields.get('tgme_widget_message_date');
  const time = elements(dateLink).find((node) => node.tagName === 'time');
  const date = attribute(time, 'datetime');

  return {
    id,
    url: `https://t.me/${handle}/${id}`,
    channel: text('tgme_widget_message_owner_name') || `@${handle}`,
    verified,
    body: body.some(({ text }) => text.trim()) ? body : [],
    date: date && Number.isFinite(Date.parse(date)) ? date : undefined,
    preview: href && {
      href,
      site: text('link_preview_site_name'),
      title: text('link_preview_title'),
      description: text('link_preview_description'),
    },
  };
}

async function channelPosts({ handle }: (typeof channels)[number]) {
  const response = await fetch(`https://t.me/s/${handle}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return [];

  const messages = new Map<number, HTML.Element>();
  let labels: HTML.Element | undefined;
  for (const node of elements(parse(await response.text()))) {
    if (!labels && classes(node).includes('tgme_channel_info_header_labels')) labels = node;

    const post = attribute(node, 'data-post')?.match(/^(\w+)\/([1-9]\d{0,9})$/);
    if (post?.[1] === handle) messages.set(Number(post[2]), node);
  }

  const verified = elements(labels).some((node) => classes(node).includes('verified-icon'));
  return [...messages]
    .sort(([a], [b]) => b - a)
    .values()
    .map(([id, message]) => readPost(handle, id, message, verified));
}

async function fetchPosts() {
  const groups = await Promise.all(channels.map(channelPosts));
  const posts = new Map<string, TelegramPost>();

  for (const [i, group] of groups.entries()) {
    const limit = posts.size + channels[i].count;
    for (const post of group) {
      const key = post.body.length ? JSON.stringify(post.body) : post.url;
      if (!posts.has(key)) posts.set(key, post);
      if (posts.size === limit) break;
    }
    if (posts.size < limit) return [];
  }
  return [...posts.values()];
}

let snapshot: Promise<TelegramPost[]> | undefined;

export function latestPosts() {
  return (snapshot ??= fetchPosts().catch(() => []));
}
