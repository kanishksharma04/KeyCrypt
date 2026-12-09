import Link from "next/link";
import { cn } from "@/lib/utils";
import { Colophon } from "@/features/landing/colophon";
import { Wordmark } from "@/features/landing/primitives";
import { DISPLAY, MONO, WRAP } from "@/features/landing/styles";

// The blog's frame, in the landing page's journal style (always the light palette).

/** Typography for a rendered post (src/features/blog/markdown.tsx). */
export const ARTICLE =
  "text-muted-foreground max-w-2xl text-[16px] leading-relaxed " +
  "[&_p]:mt-5 [&_strong]:text-foreground [&_em]:italic " +
  "[&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:text-brand-deep " +
  "[&_h2]:text-foreground [&_h2]:font-serif [&_h2]:mt-12 [&_h2]:text-[26px] [&_h2]:leading-tight [&_h2]:font-[480] [&_h2]:tracking-[-0.015em] " +
  "[&_h3]:text-foreground [&_h3]:mt-8 [&_h3]:text-[18px] [&_h3]:font-semibold " +
  "[&_ul]:mt-5 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5 [&_ol]:mt-5 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-5 [&_li]:pl-1 " +
  "[&_blockquote]:border-brand-deep [&_blockquote]:mt-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-4 " +
  "[&_code]:font-plex [&_code]:text-foreground [&_code]:bg-muted [&_code]:rounded-sm [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[13.5px] " +
  "[&_pre]:bg-muted [&_pre]:mt-5 [&_pre]:overflow-x-auto [&_pre]:border [&_pre]:p-4 [&_pre]:text-[13px] [&_pre]:leading-snug " +
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0";

export function BlogPage({
  kicker,
  title,
  lead,
  children,
}: {
  kicker: React.ReactNode;
  title: string;
  lead?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="theme-light bg-background text-foreground flex min-h-dvh flex-col">
      <header className="border-foreground border-b-[3px] border-double">
        <div className={cn(WRAP, "flex h-16 items-center justify-between gap-6")}>
          <Wordmark />
          <nav aria-label="Blog" className={cn(MONO, "text-muted-foreground flex gap-6")}>
            <Link href="/blog" className="hover:text-foreground transition-colors">
              All posts
            </Link>
          </nav>
        </div>
      </header>

      <main className={cn(WRAP, "flex-1 py-14 sm:py-20")}>
        <p className={cn(MONO, "text-brand-deep")}>{kicker}</p>
        <h1
          className={cn(
            DISPLAY,
            "mt-3 max-w-3xl text-[clamp(32px,4.2vw,52px)] leading-[1.02] font-[460] tracking-[-0.03em]"
          )}
        >
          {title}
        </h1>
        {lead ? (
          <div className="text-muted-foreground mt-5 max-w-2xl text-[17px] leading-relaxed">
            {lead}
          </div>
        ) : null}
        <div className="border-foreground mt-10 border-t pt-6">{children}</div>
      </main>

      <Colophon />
    </div>
  );
}
