'use client';

import { PreviewCard } from '@base-ui/react/preview-card';
import Link from 'fumadocs-core/link';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

function focusedTooltip() {
  return document.activeElement?.closest(
    '[data-tooltip-trigger][aria-expanded=true], [data-tooltip-popup]',
  );
}

export function Tooltip({
  tip,
  cta,
  href,
  children,
}: {
  tip?: ReactNode;
  cta?: string;
  href?: string;
  children: ReactNode;
}) {
  const id = useId();
  const popupId = id + '-popup';
  const [open, setOpen] = useState<boolean>();
  const trigger = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const hold = useRef<number>(undefined);

  function cancelHold() {
    window.clearTimeout(hold.current);
  }

  useEffect(() => {
    setOpen(false);
    return cancelHold;
  }, []);

  useEffect(() => {
    if (!open || !trigger.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) setOpen(false);
    });

    const popup = document.getElementById(popupId);
    function dismissOutside() {
      const active = document.activeElement;
      if (active !== trigger.current && !popup?.contains(active)) setOpen(false);
    }

    observer.observe(trigger.current);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [open, popupId]);

  const hasLink = cta && href;
  if (!tip && !hasLink) return children;
  if (open === undefined) {
    const title = typeof tip === 'string' ? tip : undefined;
    return hasLink ? (
      <Link href={href} title={title} className="inline-block [font-weight:inherit]">
        {children}
      </Link>
    ) : (
      <span title={title} className="inline-block">
        {children}
      </span>
    );
  }

  return (
    <PreviewCard.Root
      open={open}
      onOpenChange={(next, { reason, cancel }) => {
        const focused = focusedTooltip();
        if (reason === 'trigger-hover' && focused) return cancel();
        if (reason === 'escape-key' && focused) {
          trigger.current?.focus({ preventScroll: true });
        }
        setOpen(next);
      }}
    >
      <PreviewCard.Trigger
        id={id}
        data-tooltip-trigger
        render={<button ref={trigger} type="button" />}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popupId}
        aria-describedby={tip ? id + '-tip' : undefined}
        className="cursor-help rounded-xs [-webkit-touch-callout:none] underline decoration-dotted decoration-fd-muted-foreground underline-offset-4 hover:decoration-fd-primary focus-visible:outline-2 focus-visible:outline-fd-ring"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
        delay={150}
        closeDelay={100}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onKeyDown={(event) => {
          const tabForward = event.key === 'Tab' && !event.shiftKey;
          if (tabForward && open && link.current) {
            event.preventDefault();
            link.current.focus();
          }
        }}
        onPointerDown={({ pointerType, isPrimary }) => {
          if (pointerType === 'touch' && isPrimary) {
            hold.current = window.setTimeout(() => setOpen(true), 450);
          }
        }}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
      >
        {children}
      </PreviewCard.Trigger>
      <PreviewCard.Portal keepMounted>
        <PreviewCard.Positioner
          side="top"
          sideOffset={6}
          collisionPadding={16}
          className="z-50 data-[anchor-hidden]:invisible"
        >
          <PreviewCard.Popup
            id={popupId}
            data-tooltip-popup
            role="dialog"
            aria-labelledby={id}
            className="not-prose w-80 max-h-(--available-height) max-w-(--available-width) overflow-auto rounded-xl border border-fd-border bg-fd-popover p-4 text-sm leading-5 text-fd-popover-foreground shadow-lg"
          >
            {tip && <span id={id + '-tip'}>{tip}</span>}
            {hasLink && (
              <Link
                ref={link}
                tabIndex={-1}
                onKeyDown={(event) => {
                  if (event.key !== 'Tab') return;
                  if (event.shiftKey) event.preventDefault();
                  trigger.current?.focus({ preventScroll: true });
                }}
                className="mx-auto mt-2 block w-fit font-medium underline decoration-fd-primary underline-offset-4 hover:decoration-2"
                href={href}
              >
                {cta}
              </Link>
            )}
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}
