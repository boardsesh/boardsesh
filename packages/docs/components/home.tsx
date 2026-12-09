import Image from 'next/image';
import { asMarkdown } from 'fumadocs-core/server';
import { resolveHelpAssetUrl, type HelpShot } from '../lib/help-media';
import { HomeSearchButton } from './home-search.client';
import styles from './home.module.css';

type Guide = { href: string; title: string; body: string; shot: HelpShot };
type LinkItem = { href: string; title: string; body?: string };

function markdownLabel(label: string): string {
  return label.replace(/[\\[\]]/g, '\\$&');
}

function markdownList(items: readonly LinkItem[]): string {
  return `\n\n${items.map(({ href, title, body }) => `- [${markdownLabel(title)}](${href})${body ? `: ${body}` : ''}`).join('\n')}\n\n`;
}

export function HomeSearch({ label }: { label: string }) {
  if (asMarkdown()) {
    return '';
  }
  return <HomeSearchButton label={label} />;
}

/** Help guides as cards with a real app capture, plus the first questions climbers ask. */
export function GuideCards({
  guides,
  faq,
}: {
  guides: readonly Guide[];
  faq: { href: string; title: string; questions: readonly LinkItem[] };
}) {
  if (asMarkdown()) {
    return `${markdownList(guides)}### [${markdownLabel(faq.title)}](${faq.href})${markdownList(faq.questions)}`;
  }
  return (
    <div className={`not-prose ${styles.grid}`}>
      {guides.map(({ href, title, body, shot }, index) => (
        <a key={href} href={href} className={styles.guide}>
          <span className={styles.shot}>
            <Image
              src={resolveHelpAssetUrl(`/images/help/${shot}.webp`)}
              alt=""
              width={736}
              height={1600}
              priority={index === 0}
            />
          </span>
          <span className={styles.text}>
            <span className={styles.title}>{title}</span>
            <span className={styles.body}>{body}</span>
          </span>
        </a>
      ))}
      <div className={styles.faq}>
        <a href={faq.href} className={styles.title}>
          {faq.title}
        </a>
        <ul>
          {faq.questions.map(({ href, title }) => (
            <li key={href}>
              <a href={href}>{title}</a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Developer guides and API references as plain text cards. */
export function LinkCards({ items }: { items: readonly LinkItem[] }) {
  if (asMarkdown()) {
    return markdownList(items);
  }
  return (
    <div className={`not-prose ${styles.links}`}>
      {items.map(({ href, title, body }) => (
        <a key={href} href={href} className={styles.link}>
          <span className={styles.title}>{title}</span>
          {body ? <span className={styles.body}>{body}</span> : null}
        </a>
      ))}
    </div>
  );
}

export const homeComponents = { HomeSearch, GuideCards, LinkCards };
