// The WHATWG URL parser, a global in browsers and Node; this package compiles without DOM or Node types.
declare const URL: new (url: string) => { protocol: string };

/** An absolute `http://` or `https://` URL: never `javascript:`, `data:` or a path. */
export function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}
