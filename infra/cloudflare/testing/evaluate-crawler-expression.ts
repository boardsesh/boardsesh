/** Interpret the small grammar shipped by these WAF rules, including scoped exceptions. */
export function evaluateCrawlerExpression(
  expression: string,
  request: {
    pathname: string;
    userAgent: string;
    method: string;
    host: string;
    verified?: boolean;
    cookie?: string;
    query?: string;
    rsc?: boolean;
    header?: string;
    accept?: string;
  },
): boolean {
  const quotedStrings = (set: string): string[] => [...set.matchAll(/"([^"]*)"/g)].map(([, text]) => text);
  const parsed = expression
    .replace(/http\.request\.uri\.path strict wildcard "([^"]+)"/g, (_match, pattern: string) => {
      // These path patterns use literal segments and unescaped stars only.
      if (!/^[a-zA-Z0-9/*-]+$/.test(pattern)) {
        throw new Error('Unexpected wildcard path');
      }
      return String(new RegExp('^' + pattern.replaceAll('*', '.*') + '$').test(request.pathname));
    })
    .replaceAll('cf.client.bot', String(!!request.verified))
    .replace(/any\(http\.request\.headers\["([^"]+)"\]\[\*\] != ""\)/g, (_match, name: string) =>
      String((name === 'rsc' && !!request.rsc) || request.header === name),
    )
    .replaceAll('http.request.uri.query eq ""', String(!request.query))
    .replace(/http\.request\.method in \{([^}]*)\}/g, (_match, methods: string) =>
      String(quotedStrings(methods).includes(request.method)),
    )
    .replace(/http\.cookie contains "([^"]*)"/g, (_match, name: string) => String(!!request.cookie?.includes(name)))
    .replace(/http\.request\.uri\.query contains "([^"]*)"/g, (_match, key: string) =>
      String(!!request.query?.includes(key)),
    )
    .replaceAll(
      'any(http.request.headers["accept"][*] contains "text/html")',
      String(!!request.accept?.includes('text/html')),
    )
    .replace(/substring\(http\.request\.uri\.path, 0, (\d+)\) in \{([^}]*)\}/g, (_match, length: string, set: string) =>
      String(quotedStrings(set).includes(request.pathname.slice(0, Number(length)))),
    )
    .replace(/http\.request\.uri\.path in \{([^}]*)\}/g, (_match, set: string) =>
      String(quotedStrings(set).includes(request.pathname)),
    )
    .replace(/lower\(http\.user_agent\) contains "([^"]*)"/g, (_match, token: string) =>
      String(request.userAgent.toLowerCase().includes(token)),
    )
    .replace(/http\.host eq "([^"]*)"/g, (_match, host: string) => String(request.host === host))
    .replace(/http\.request\.method eq "([^"]*)"/g, (_match, method: string) => String(request.method === method))
    .replace(/http\.request\.uri\.path eq "([^"]*)"/g, (_match, path: string) => String(request.pathname === path))
    .replace(/http\.request\.uri\.path contains "([^"]*)"/g, (_match, segment: string) =>
      String(request.pathname.includes(segment)),
    )
    .replace(/starts_with\(http\.request\.uri\.path, "([^"]*)"\)/g, (_match, prefix: string) =>
      String(request.pathname.startsWith(prefix)),
    )
    .replace(/ends_with\(http\.request\.uri\.path, "([^"]*)"\)/g, (_match, suffix: string) =>
      String(request.pathname.endsWith(suffix)),
    );
  const tokens = parsed.match(/true|false|not|and|or|[()]/g) ?? [];
  if (tokens.join('') !== parsed.replaceAll(/\s/g, '')) {
    throw new Error(`Unexpected WAF grammar: ${parsed}`);
  }
  let cursor = 0;
  const atom = (): boolean => {
    const token = tokens[cursor++];
    if (token === 'not') {
      return !atom();
    }
    if (token === '(') {
      const result = disjunction();
      if (tokens[cursor++] !== ')') {
        throw new Error('Unbalanced WAF expression');
      }
      return result;
    }
    if (token !== 'true' && token !== 'false') {
      throw new Error('Unexpected WAF token');
    }
    return token === 'true';
  };
  const conjunction = (): boolean => {
    let result = atom();
    while (tokens[cursor] === 'and') {
      cursor++;
      const next = atom();
      result = result && next;
    }
    return result;
  };
  const disjunction = (): boolean => {
    let result = conjunction();
    while (tokens[cursor] === 'or') {
      cursor++;
      const next = conjunction();
      result = result || next;
    }
    return result;
  };
  const result = disjunction();
  if (cursor !== tokens.length) {
    throw new Error('Unconsumed WAF tokens');
  }
  return result;
}
