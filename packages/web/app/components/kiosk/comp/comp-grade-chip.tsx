'use client';

// The live climb's grade at hero size, filled with its grade colour. The
// V-grade always shows whole; the chip grows to fit it rather than cutting it.

import React from 'react';
import Box from '@mui/material/Box';
import { getGradeColor, readableTextColor } from '@boardsesh/board-constants';
import type { CompGradeDisplay } from '@boardsesh/kiosk';
import styles from './comp-climb.module.css';

export default function CompGradeChip({ label, grade }: { label: string | null; grade: CompGradeDisplay }) {
  const fill = getGradeColor(label);
  return (
    <Box
      component="span"
      className={styles.gradeChip}
      sx={fill === undefined ? undefined : { bgcolor: fill, color: readableTextColor(fill) }}
    >
      {grade.primary}
    </Box>
  );
}
