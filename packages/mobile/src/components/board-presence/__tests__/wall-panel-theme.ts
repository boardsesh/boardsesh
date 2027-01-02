/** The slice of the theme the wall panel reads, shared by the sheet's and the panel's tests. */
export const wallPanelTheme = {
  variant: 'material',
  systemColors: {
    label: '#000',
    secondaryLabel: '#666',
    tertiaryLabel: '#999',
    secondaryBackground: '#f2f2f7',
    separator: '#ccc',
  },
  m3: { onSurfaceVariant: '#49454F' },
  brandColors: { warning: '#B45309', primary: '#6D28D9' },
} as const;
