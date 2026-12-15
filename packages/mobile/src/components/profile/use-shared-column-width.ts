import { useCallback, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';

/**
 * One width for a column across every row, the widest cell's, so every bar gets the same track and
 * the bars share one centre line at every text size and grade format. Each cell reports its own
 * natural width (measure content without the min width applied); the column takes the largest.
 */
export function useSharedColumnWidth(rows: readonly { label: string }[], min: number) {
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const onLayout = useCallback((label: string, event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    setWidths((current) => (current[label] === width ? current : { ...current, [label]: width }));
  }, []);
  const width = rows.reduce((widest, row) => Math.max(widest, widths[row.label] ?? 0), min);
  return { width, onLayout };
}
