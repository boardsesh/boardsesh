import type React from 'react';
import Box from '@mui/material/Box';
import { boardShellSx } from '@/app/components/climb-front-door/board-shell-sx';

/** Slug resolution, access checks and labels belong to the server page. */
export default function BoardSlugLayout({ children }: { children: React.ReactNode }) {
  return <Box sx={boardShellSx}>{children}</Box>;
}
