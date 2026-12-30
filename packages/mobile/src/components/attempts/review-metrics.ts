/**
 * From extra-extra-large (1.235 on iPhone) the words and the label no longer fit side by side: the widest
 * pair needs 398 points in English and 434 in Spanish. One size smaller they still fit on a 393 point phone.
 */
export const isLargeText = (fontScale: number) => fontScale >= 1.2;
