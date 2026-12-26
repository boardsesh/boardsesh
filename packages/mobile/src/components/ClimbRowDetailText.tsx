import { Text } from './Text';

/**
 * What a host adds to a climb row: its details on one line, where a long note at the end gives way, and under that
 * the words that are never cut. Those take a second line at large text.
 */
export function ClimbRowDetailText({ parts, whole }: { parts?: readonly string[]; whole?: string | null }) {
  const details = parts?.filter((part) => part.length > 0).join(' · ');
  return (
    <>
      {details ? (
        <Text tone="secondary" variant="caption1" numberOfLines={1}>
          {details}
        </Text>
      ) : null}
      {whole ? (
        <Text tone="secondary" variant="caption1">
          {whole}
        </Text>
      ) : null}
    </>
  );
}
