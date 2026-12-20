'use client';

import { useMemo, useState } from 'react';
import { Accordions, Accordion } from 'fumadocs-ui/components/accordion';
import { Tabs, Tab } from 'fumadocs-ui/components/tabs';
import { tokenizeGraphQL, type SchemaSection } from '@boardsesh/web-api-docs/graphql';
import type { GraphQLLabels } from '../lib/graphql-labels';
import styles from './graphql-schema.module.css';

function SchemaBlock({ content }: { content: string }) {
  const lines = useMemo(() => tokenizeGraphQL(content), [content]);
  return (
    <pre className={styles.schema}>
      <code>
        {lines.map((tokens, lineIndex) => (
          <span key={lineIndex}>
            {tokens.map((token, tokenIndex) => (
              <span key={tokenIndex} className={styles[token.type]}>
                {token.text}
              </span>
            ))}
            {lineIndex < lines.length - 1 ? '\n' : ''}
          </span>
        ))}
      </code>
    </pre>
  );
}

export function GraphQLSchemaViewer({ sections, labels }: { sections: SchemaSection[]; labels: GraphQLLabels }) {
  const [query, setQuery] = useState('');
  const schema = useMemo(() => sections.map((section) => section.content).join('\n\n'), [sections]);
  const matching = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return normalizedQuery
      ? sections.filter((section) => section.content.toLowerCase().includes(normalizedQuery))
      : sections;
  }, [sections, query]);
  const groups: { title: string; sections: SchemaSection[] }[] = [
    {
      title: labels.operations,
      sections: matching.filter((section) => ['query', 'mutation', 'subscription'].includes(section.type)),
    },
    { title: labels.types, sections: matching.filter((section) => section.type === 'type') },
    { title: labels.inputs, sections: matching.filter((section) => section.type === 'input') },
    { title: labels.enums, sections: matching.filter((section) => section.type === 'enum') },
    {
      title: labels.others,
      sections: matching.filter((section) => ['union', 'scalar', 'interface', 'directive'].includes(section.type)),
    },
  ];
  return (
    <div>
      <div className={styles.search}>
        <input
          type="search"
          aria-label={labels.search}
          placeholder={labels.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query ? (
          <button type="button" onClick={() => setQuery('')}>
            {labels.clear}
          </button>
        ) : null}
      </div>
      <Tabs items={[...groups.map((group) => `${group.title} (${group.sections.length})`), labels.full]}>
        {groups.map((group) => (
          <Tab key={group.title}>
            {group.sections.length ? (
              <Accordions type="multiple">
                {group.sections.map((section) => (
                  <Accordion key={section.name} title={section.name}>
                    <SchemaBlock content={section.content} />
                  </Accordion>
                ))}
              </Accordions>
            ) : (
              <p>{labels.empty}</p>
            )}
          </Tab>
        ))}
        <Tab>
          <SchemaBlock content={schema} />
        </Tab>
      </Tabs>
    </div>
  );
}
