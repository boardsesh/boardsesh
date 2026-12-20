import { PUBLIC_API_CHANGELOG } from '@boardsesh/public-api';
import { asMarkdown } from 'fumadocs-core/server';

export function ApiChangelog() {
  if (asMarkdown()) {
    return PUBLIC_API_CHANGELOG.map(
      (entry) => `\n\n### ${entry.date}\n\n${entry.changes.map((change) => `- ${change}`).join('\n')}`,
    ).join('');
  }
  return PUBLIC_API_CHANGELOG.map((entry) => (
    <section key={`${entry.date}-${entry.documentSha256}`}>
      <h3 id={`${entry.date}-${entry.documentSha256.slice(0, 8)}`}>{entry.date}</h3>
      <ul>
        {entry.changes.map((change) => (
          <li key={change}>{change}</li>
        ))}
      </ul>
    </section>
  ));
}
