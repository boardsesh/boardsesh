// For suites that mock react-native to DOM, where nothing has a size.
export const INTRO_GUTTER = 24;
export const useClimbLaterIntroSize = () => ({ snapPoints: ['50%'], onPageLayout: () => {}, bottomInset: 0 });
export const useClimbLaterIntroHeading = (title: string) => withPlainSpaces(title);
export const withPlainSpaces = (text: string) => text.replaceAll('\u00A0', ' ');
