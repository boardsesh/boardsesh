import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

export function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) {
    return null;
  }
  return (
    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
      <Typography variant="caption" sx={{ fontWeight: 600, color: 'var(--neutral-500)', minWidth: 90 }}>
        {label}
      </Typography>
      <Typography variant="caption" sx={{ color: 'var(--neutral-700)', wordBreak: 'break-word' }}>
        {value}
      </Typography>
    </Box>
  );
}
