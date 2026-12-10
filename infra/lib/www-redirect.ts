/**
 * Source of the CloudFront Function that sends `www` and legacy hosts to the apex with a 301
 * (308 for methods other than GET and HEAD, so POST bodies survive),
 * keeping the path and query string (DESIGN.md §3.4). On the apex, page URLs resolve to static index files.
 * API, MCP, assets and unknown hosts pass through untouched.
 *
 * CloudFront Functions run their own small JavaScript runtime, so this is
 * JavaScript in a string, kept to plain ES5. `test/www-redirect.test.ts` runs
 * the exact string that ships.
 */
export function wwwRedirectFunctionCode(options: {
  apex: string;
  redirects: readonly string[];
}): string {
  return `function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';
  if (${JSON.stringify(options.redirects)}.indexOf(host) === -1) {
    // S3 REST origins do not resolve directory indexes. Rewrite only public
    // page routes; never rewrite API, MCP, OAuth metadata or user assets.
    if (host === ${JSON.stringify(options.apex)} &&
        /^\\/(start|status|report|create|upload|account|submissions|review|admin|privacy|terms)\\/?$/.test(request.uri)) {
      request.uri = request.uri.replace(/\\/$/, '') + '/index.html';
    }
    if (host === ${JSON.stringify(options.apex)} && request.uri === '/browse/') request.uri = '/browse';
    return request;
  }

  // CloudFront hands over the query string parsed, with keys and values as the
  // viewer sent them, so they go back out unchanged.
  var pairs = [];
  for (var key in request.querystring) {
    var entry = request.querystring[key];
    if (entry.multiValue) {
      for (var i = 0; i < entry.multiValue.length; i++) {
        pairs.push(key + '=' + entry.multiValue[i].value);
      }
    } else {
      pairs.push(key + '=' + entry.value);
    }
  }
  var query = pairs.length > 0 ? '?' + pairs.join('&') : '';

  // 301 lets clients turn a POST into a GET and drop the body, which breaks
  // MCP and OAuth calls still sent to an old host. Non-GET/HEAD gets 308,
  // which keeps the method and body.
  var keep = request.method === 'GET' || request.method === 'HEAD';
  return {
    statusCode: keep ? 301 : 308,
    statusDescription: keep ? 'Moved Permanently' : 'Permanent Redirect',
    headers: {
      location: { value: ${JSON.stringify(`https://${options.apex}`)} + request.uri + query }
    }
  };
}
`;
}
