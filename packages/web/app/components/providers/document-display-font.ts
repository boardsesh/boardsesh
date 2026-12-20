import localFont from 'next/font/local';

export const documentDisplayFont = localFont({
  src: '../../fonts/GeistVF.woff',
  variable: '--font-display',
  display: 'swap',
  // Public and application detail pages share headings; marketing uses system fonts.
  preload: false,
});
