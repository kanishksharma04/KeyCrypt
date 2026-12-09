import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ARTICLE, BlogPage } from "@/features/blog/blog-page";
import { Markdown } from "@/features/blog/markdown";
import { formatPostDate, getPost, listPosts } from "@/features/blog/posts";

// The posts are compiled into the build (src/features/blog/posts.ts); any other
// slug is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return listPosts().map((post) => ({ slug: post.slug }));
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = getPost((await params).slug);
  return post ? { title: post.title, description: post.summary } : {};
}

export default async function BlogPostPage({ params }: Props) {
  const post = getPost((await params).slug);
  if (!post) notFound();
  return (
    <BlogPage
      kicker={
        <>
          Blog · <time dateTime={post.date}>{formatPostDate(post.date)}</time>
        </>
      }
      title={post.title}
      lead={<p>{post.summary}</p>}
    >
      <article className={ARTICLE}>
        <Markdown source={post.body} />
      </article>
    </BlogPage>
  );
}
