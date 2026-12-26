/**
 * www and the backend host are both behind Cloudflare. A rewrite from one to
 * the other passes on the visitor's request headers, and Cloudflare answers
 * ours with a 403 (error 1000): it refuses a request that brings
 * CF-Connecting-IP but no CDN-Loop. It sets these headers again itself, with
 * this server's address, which is what the backend's rate limits then count.
 */
export function withoutCloudflareHeaders(headers: Headers): Headers {
  return new Headers([...headers].filter(([name]) => !name.startsWith('cf-') && name !== 'true-client-ip'));
}

/** The paths next.config.mjs rewrites to the backend host. A rewrite there cannot drop request headers itself. */
export function isBackendRewritePath(pathname: string): boolean {
  return pathname === '/api/internal/board-render' || pathname === '/api/internal/board-geometry';
}
