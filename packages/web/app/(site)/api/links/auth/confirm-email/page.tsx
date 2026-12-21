// Older iOS association files already exclude /api/*. Serve the page here
// directly so opening an email never redirects back into a claimed path.
export { default, generateMetadata } from '@/app/(site)/auth/confirm-email/page';
