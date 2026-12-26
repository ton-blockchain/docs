import { ArrowUpRight, BadgeCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Telegram } from '@/components/ui/logo';
import { channels, latestPosts, type TelegramPost } from '@/lib/telegram';
import styles from './developer-updates.module.css';

const externalLink = { target: '_blank', rel: 'noreferrer' };
const linkClass = 'text-sm font-medium text-fd-primary underline-offset-2 [&:hover]:underline';
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export async function DeveloperUpdates() {
  const posts = await latestPosts();
  if (!posts.length) return null;

  return (
    <section id="developer-updates" className="mt-12 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-balance text-2xl font-semibold tracking-tight">
          Developer updates
          <span aria-hidden className="size-6 shrink-0 text-fd-primary">
            <Telegram />
          </span>
        </h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {channels.map(({ handle }) => (
            <a
              key={handle}
              className={`flex items-center gap-1 ${linkClass}`}
              href={`https://t.me/${handle}`}
              aria-label={`View @${handle} on Telegram`}
              {...externalLink}
            >
              @{handle} <ArrowUpRight className="size-4" />
            </a>
          ))}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-3 lg:gap-5">
        {posts.map((post) => (
          <PostCard key={post.url} {...post} />
        ))}
      </div>
    </section>
  );
}

function PostCard({ id, url, channel, verified, body, preview, date }: TelegramPost) {
  const showBody = body.length > 0;
  const parts = showBody ? body : [{ text: 'Read on Telegram.', italic: true, href: url }];

  return (
    <article
      className="flex max-h-[clamp(20rem,60dvh,32rem)] flex-col overflow-clip rounded-2xl
        border border-fd-border bg-fd-card px-4 py-3"
    >
      <header className="mb-1 flex shrink-0 items-center justify-between gap-2">
        <h3 className="min-w-0 text-base font-semibold">
          <a
            className="flex items-center gap-1.5 hover:text-fd-primary"
            href={url}
            {...externalLink}
            aria-label={`Open ${channel} post ${id} on Telegram`}
          >
            <span className="truncate">{channel}</span>
            {verified && (
              <BadgeCheck
                aria-label="Verified"
                className="size-5 shrink-0 fill-current stroke-fd-card"
              />
            )}
          </a>
        </h3>
        {date && (
          <time className="shrink-0 text-sm text-fd-muted-foreground" dateTime={date}>
            {dateFormat.format(new Date(date))}
          </time>
        )}
      </header>
      <div className="-mb-5 overflow-hidden scroll-pb-20 pb-5 wrap-anywhere">
        <p dir="auto" className="whitespace-pre-wrap text-sm/[1.32]">
          {parts.map((part, i) => (
            <Inline key={i} {...part} />
          ))}
        </p>
        {showBody && preview && (
          <a
            href={preview.href}
            {...externalLink}
            className="mt-2 block rounded border-l-[0.1875rem] border-current bg-fd-accent
              px-2 py-1.5 text-xs/tight hover:text-fd-primary"
          >
            <span className="block font-medium">{preview.site}</span>
            <strong className="block font-semibold">{preview.title}</strong>
            <span className="whitespace-pre-wrap">{preview.description}</span>
          </a>
        )}
      </div>
      {showBody && (
        <footer className={styles.footer}>
          <a className={`${styles.more} ${linkClass}`} href={url} {...externalLink}>
            Read on Telegram
          </a>
        </footer>
      )}
    </article>
  );
}

function Inline(part: TelegramPost['body'][number]) {
  let text: ReactNode = part.text;
  if (part.bold) text = <strong className="font-semibold">{text}</strong>;
  if (part.italic) text = <em>{text}</em>;
  if (part.code) text = <code className="text-[0.9em]">{text}</code>;
  if (!part.href) return text;

  return (
    <a
      href={part.href}
      {...externalLink}
      className="underline decoration-fd-muted-foreground/50 underline-offset-2
        hover:text-fd-primary"
    >
      {text}
    </a>
  );
}
