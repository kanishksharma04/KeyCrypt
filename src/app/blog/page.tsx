import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { BlogPage } from "@/features/blog/blog-page";
import { formatPostDate, listPosts } from "@/features/blog/posts";
import { DISPLAY, MONO } from "@/features/landing/styles";

export const metadata: Metadata = {
  title: "Blog",
  description: "How KeyCrypt works, in plain terms, and how to check it.",
};

export default function BlogIndexPage() {
  const posts = listPosts();
  return (
    <BlogPage
      kicker="Blog"
      title="Notes on how KeyCrypt works"
      lead={<p>How it protects your vault, in plain terms, and how you can check it yourself.</p>}
    >
      <ul className="max-w-3xl divide-y">
        {posts.map((post) => (
          <li key={post.slug} className="py-6">
            <p className={cn(MONO, "text-faint")}>
              <time dateTime={post.date}>{formatPostDate(post.date)}</time>
            </p>
            <h2
              className={cn(
                DISPLAY,
                "mt-2 text-[24px] leading-tight font-[480] tracking-[-0.015em]"
              )}
            >
              <Link href={`/blog/${post.slug}`} className="hover:text-brand-deep transition-colors">
                {post.title}
              </Link>
            </h2>
            <p className="text-muted-foreground mt-2 max-w-2xl text-[15px] leading-relaxed">
              {post.summary}
            </p>
          </li>
        ))}
      </ul>
    </BlogPage>
  );
}
