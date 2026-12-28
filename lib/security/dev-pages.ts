/** Developer pages (/dev and everything under it) do not exist in production. proxy.ts answers 404 for them. */
export function isHiddenDevPage(env: { NODE_ENV?: string }, pathname: string): boolean {
  return env.NODE_ENV === 'production' && /^\/dev(\/|$)/i.test(pathname);
}
