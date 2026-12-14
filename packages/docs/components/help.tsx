import Image from 'next/image';
import type { ComponentProps, ReactNode } from 'react';
import { asMarkdown } from 'fumadocs-core/server';
import { Callout as FumadocsCallout } from 'fumadocs-ui/components/callout';
import { Step as FumadocsStep, Steps as FumadocsSteps } from 'fumadocs-ui/components/steps';
import { Tab as FumadocsTab, Tabs as FumadocsTabs } from 'fumadocs-ui/components/tabs';
import { buildStoreUrl } from '@boardsesh/store-links';
import {
  helpVideoSources,
  resolveHelpAssetUrl,
  type HelpClipName,
  type HelpShot,
  type HelpWalkthroughName,
} from '../lib/help-media';
import styles from './help.module.css';

type HelpMediaLabels = { alt: string; caption?: string };

function markdownLabel(label: string): string {
  return label.replace(/[\\[\]]/g, '\\$&');
}

/** Opt in before rendering children so client UI never leaks into agent files. */
export function Callout(props: ComponentProps<typeof FumadocsCallout>) {
  if (asMarkdown()) {
    return (
      <blockquote>
        {props.title ? (
          <p>
            <strong>{props.title}</strong>
          </p>
        ) : null}
        {props.children}
      </blockquote>
    );
  }
  return <FumadocsCallout {...props} />;
}

export function Steps({ children }: { children: ReactNode }) {
  if (asMarkdown()) {
    return <ol>{children}</ol>;
  }
  return <FumadocsSteps>{children}</FumadocsSteps>;
}

export function Step({ children }: { children: ReactNode }) {
  if (asMarkdown()) {
    return <li>{children}</li>;
  }
  return <FumadocsStep>{children}</FumadocsStep>;
}

export function Tabs(props: ComponentProps<typeof FumadocsTabs>) {
  if (asMarkdown()) {
    return <div>{props.children}</div>;
  }
  return <FumadocsTabs {...props} />;
}

export function Tab(props: ComponentProps<typeof FumadocsTab>) {
  if (asMarkdown()) {
    return (
      <section>
        {props.value ? <h3>{props.value}</h3> : null}
        {props.children}
      </section>
    );
  }
  return <FumadocsTab {...props} />;
}

export function HelpClip({
  name,
  alt,
  caption,
  unsupported,
}: HelpMediaLabels & {
  name: HelpClipName;
  unsupported: string;
}) {
  const sources = helpVideoSources(name);
  if (asMarkdown()) {
    return `\n\n![${markdownLabel(alt)}](${sources.poster})\n\n[${markdownLabel(caption ?? alt)}](${sources.mp4}) · [WebM](${sources.webm})\n\n`;
  }
  return (
    <figure className={styles.figure}>
      <video
        className={styles.phone}
        poster={sources.poster}
        width={736}
        height={1600}
        aria-label={alt}
        muted
        loop
        playsInline
        preload="none"
        controls
      >
        <source src={sources.webm} type="video/webm" />
        <source src={sources.mp4} type="video/mp4" />
        {unsupported}
      </video>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

export function HelpWalkthrough({
  name,
  alt,
  unsupported,
  wideLabel,
  phoneLabel,
}: {
  name: HelpWalkthroughName;
  alt: string;
  unsupported: string;
  wideLabel: string;
  phoneLabel: string;
}) {
  const landscape = helpVideoSources(`${name}-landscape`);
  const portrait = helpVideoSources(name);
  if (asMarkdown()) {
    return `\n\n${alt}\n\n[${markdownLabel(wideLabel)}](${landscape.mp4}) · [${markdownLabel(phoneLabel)}](${portrait.mp4})\n\n![${markdownLabel(alt)}](${landscape.poster})\n\n`;
  }
  return (
    <Tabs items={[wideLabel, phoneLabel]}>
      <Tab value={wideLabel}>
        <video
          className={styles.landscape}
          poster={landscape.poster}
          width={1280}
          height={720}
          aria-label={alt}
          muted
          playsInline
          preload="none"
          controls
        >
          <source src={landscape.webm} type="video/webm" />
          <source src={landscape.mp4} type="video/mp4" />
          {unsupported}
        </video>
      </Tab>
      <Tab value={phoneLabel}>
        <video
          className={styles.phone}
          poster={portrait.poster}
          width={720}
          height={1280}
          aria-label={alt}
          muted
          playsInline
          preload="none"
          controls
        >
          <source src={portrait.webm} type="video/webm" />
          <source src={portrait.mp4} type="video/mp4" />
          {unsupported}
        </video>
      </Tab>
    </Tabs>
  );
}

export function Screenshot({
  shot,
  path,
  alt,
  caption,
  cropped = false,
  variant = 'phone',
  width = 736,
  height = 1600,
}: HelpMediaLabels & {
  shot?: HelpShot;
  path?: string;
  cropped?: boolean;
  /** `desktop` shows a website capture full-width instead of as a phone. */
  variant?: 'phone' | 'desktop';
  width?: number;
  height?: number;
}) {
  if (!shot && !path) {
    throw new Error('A help screenshot needs a shot or path');
  }
  const sourceUrl = resolveHelpAssetUrl(path ?? `/images/help/${shot}.webp`);
  if (asMarkdown()) {
    return `\n\n![${markdownLabel(alt)}](${sourceUrl})${caption ? `\n\n${caption}` : ''}\n\n`;
  }
  return (
    <figure className={styles.figure}>
      <div className={cropped ? styles.cropped : undefined}>
        <Image
          className={variant === 'desktop' ? styles.landscape : styles.phone}
          src={sourceUrl}
          alt={alt}
          width={width}
          height={height}
          sizes={variant === 'desktop' ? '(max-width: 768px) 100vw, 768px' : '(max-width: 640px) 100vw, 352px'}
          // Website captures are taken at 2x: a dialog shows at its real size, not stretched to the column.
          style={variant === 'desktop' ? { maxWidth: `${width / 2}px` } : undefined}
        />
      </div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

type WallButtonState = {
  shot: 'preview' | 'drive-timed' | 'drive-open';
  label: string;
  title: string;
  body: string;
  alt: string;
  driving: boolean;
};

export function WallButtonStates({ states }: { states: readonly WallButtonState[] }) {
  if (asMarkdown()) {
    return states
      .map(
        ({ shot, label, title, body, alt }) =>
          `\n\n### ${title}\n\n${label}: ${body}\n\n![${markdownLabel(alt)}](${resolveHelpAssetUrl(`/images/help/${shot}.webp`)})\n\n`,
      )
      .join('');
  }
  return (
    <ul className={`not-prose ${styles.states}`}>
      {states.map(({ shot, label, title, body, alt, driving }) => (
        <li key={shot} className={styles.state}>
          <div className={styles.buttonCrop}>
            <Image
              src={resolveHelpAssetUrl(`/images/help/${shot}.webp`)}
              alt={alt}
              width={736}
              height={1600}
              sizes="700px"
            />
          </div>
          <p className={driving ? styles.drivingLabel : styles.lookingLabel}>{label}</p>
          <h3>{title}</h3>
          <p>{body}</p>
        </li>
      ))}
    </ul>
  );
}

type SwipeDiagramLabels = {
  description: string;
  listCaption: string;
  listCurrent: string;
  listPrevious: string;
  listNext: string;
  wallCaption: string;
  preview: string;
  putOnBoard: string;
  onWall: string;
  upNext: string;
  thenFrom: string;
  endCard: string;
};

export function SwipeDiagram({ labels }: { labels: SwipeDiagramLabels }) {
  if (asMarkdown()) {
    return `\n\n${labels.description}\n\n${labels.listCaption}\n\n${labels.listPrevious} ← ${labels.listCurrent} → ${labels.listNext}\n\n${labels.wallCaption}\n\n${labels.preview} → ${labels.putOnBoard} → ${labels.onWall} → ${labels.upNext} → ${labels.thenFrom} → ${labels.endCard}\n\n`;
  }
  return (
    <figure role="img" aria-label={labels.description} className={`not-prose ${styles.diagram}`}>
      <div aria-hidden="true">
        <p>{labels.listCaption}</p>
        <div className={styles.flow}>
          <span>{labels.listPrevious}</span>
          <span className={styles.arrow}>←</span>
          <strong>{labels.listCurrent}</strong>
          <span className={styles.arrow}>→</span>
          <span>{labels.listNext}</span>
        </div>
        <p>{labels.wallCaption}</p>
        <div className={styles.track}>
          <span>{labels.preview}</span>
          <span className={styles.action}>↓ {labels.putOnBoard}</span>
          <strong>{labels.onWall}</strong>
          <span className={styles.arrow}>↓</span>
          <span>{labels.upNext}</span>
          <span className={styles.arrow}>↓</span>
          <span>{labels.thenFrom}</span>
          <span className={styles.arrow}>↓</span>
          <span>{labels.endCard}</span>
        </div>
      </div>
    </figure>
  );
}

export function UiLabel({ children }: { children?: ReactNode }) {
  asMarkdown();
  return <strong className={styles.uiLabel}>{children}</strong>;
}

export function InstallLinks({
  placement = 'help',
  iosLabel,
  androidLabel,
}: {
  placement?: 'help' | 'help-spray';
  iosLabel: string;
  androidLabel: string;
}) {
  const iosUrl = buildStoreUrl('ios', { placement, appStoreProviderId: process.env.NEXT_PUBLIC_APP_STORE_PROVIDER_ID });
  const androidUrl = buildStoreUrl('android', { placement });
  if (asMarkdown()) {
    return `\n\n[${markdownLabel(iosLabel)}](${iosUrl}) · [${markdownLabel(androidLabel)}](${androidUrl})\n\n`;
  }
  return (
    <div className={`not-prose ${styles.installLinks}`}>
      <a href={iosUrl}>{iosLabel}</a>
      <a href={androidUrl}>{androidLabel}</a>
    </div>
  );
}

export const helpComponents = {
  HelpClip,
  HelpWalkthrough,
  Screenshot,
  WallButtonStates,
  SwipeDiagram,
  UiLabel,
  InstallLinks,
  Callout,
  Steps,
  Step,
  Tabs,
  Tab,
};
