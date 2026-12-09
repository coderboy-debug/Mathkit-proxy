const crypto = require('crypto');
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const dnsPromises = dns.promises;
const net = require('net');
const path = require('path');
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_TTL = 60 * 60 * 1000;
const sessions = new Map();
const ALLOWED_HOSTS = ['poki.com', 'crazygames.com'];
const HOP_BY_HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'content-encoding',
  'x-frame-options', 'content-security-policy',
  'content-security-policy-report-only', 'cross-origin-opener-policy'
]);

app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

function encodeUrl(value) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function decodeUrl(value) {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Ungültige URL-Kodierung.');
  const decoded = Buffer.from(value, 'base64url').toString('utf8');
  const target = new URL(decoded);
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Nur HTTP(S)-URLs sind erlaubt.');
  return target;
}

function getSession(req, res) {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)proxy_sid=([^;]+)/);
  let id = match && match[1];
  if (!id || !sessions.has(id)) {
    id = crypto.randomBytes(24).toString('hex');
    sessions.set(id, { lastUsed: Date.now(), cookies: new Map() });
    res.cookie('proxy_sid', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: SESSION_TTL });
  }
  const session = sessions.get(id);
  session.lastUsed = Date.now();
  return { id, session };
}

function isPrivateAddress(address) {
  // DNS may return IPv4-mapped IPv6 addresses; normalize those first.
  const lower = address.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (net.isIP(address) === 4) {
    const octets = address.split('.').map(Number);
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIP(address) === 6) {
    return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') ||
      lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb');
  }
  return true;
}

async function assertSafeTarget(target, req) {
  const hostname = target.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.some((domain) => hostname === domain || hostname.endsWith('.' + domain))) {
    throw new Error('Nur Poki und CrazyGames sind verfügbar.');
  }
  const requestHosts = [req.hostname, req.get('x-forwarded-host') || '']
    .map((host) => host.split(':')[0].toLowerCase()).filter(Boolean);
  const configuredHost = (process.env.PUBLIC_HOST || '').replace(/^https?:\/\//, '').split('/')[0].split(':')[0].toLowerCase();
  if (target.hostname.toLowerCase() === 'localhost' || requestHosts.includes(target.hostname.toLowerCase()) ||
      (configuredHost && target.hostname.toLowerCase() === configuredHost)) {
    throw new Error('Der Proxy darf sich nicht selbst aufrufen.');
  }
  const records = await dnsPromises.lookup(target.hostname, { all: true, verbatim: true });
  if (!records.length || records.some((record) => isPrivateAddress(record.address))) {
    throw new Error('Lokale, private oder reservierte Netzwerkadressen sind gesperrt.');
  }
}

function isRewritable(value) {
  return value && !/^(?:#|data:|javascript:|mailto:|tel:|about:|blob:)/i.test(value.trim());
}

function proxied(value, base) {
  if (!isRewritable(value)) return value;
  try {
    const absolute = new URL(value.trim(), base);
    if (!['http:', 'https:'].includes(absolute.protocol)) return value;
    return `/proxy?url=${encodeUrl(absolute.href)}`;
  } catch {
    return value;
  }
}

function rewriteSrcset(srcset, base) {
  return srcset.split(',').map((candidate) => {
    const bits = candidate.trim().split(/\s+/);
    return bits.length ? [proxied(bits.shift(), base), ...bits].join(' ') : candidate;
  }).join(', ');
}

function rewriteCss(css, base) {
  let out = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (all, quote, url) => {
    const rewritten = proxied(url, base);
    return rewritten === url ? all : `url(${quote}${rewritten}${quote})`;
  });
  out = out.replace(/@import\s+(?:url\(\s*)?(['"])(.*?)\1\s*\)?/gi, (all, quote, url) => {
    const rewritten = proxied(url, base);
    return rewritten === url ? all : all.replace(url, rewritten);
  });
  return out;
}

const CLIENT_HOOK = `<script>(function(){const p='/proxy?url=';const e=u=>{try{let x=new URL(u,location.href);return /^https?:$/.test(x.protocol)?p+btoa(unescape(encodeURIComponent(x.href))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,''):u}catch(_){return u}};const f=window.fetch;window.fetch=function(i,o){if(i instanceof Request)return f.call(this,new Request(e(i.url),i),o);return f.call(this,e(i),o)};const o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){return o.call(this,m,e(u),...Array.prototype.slice.call(arguments,2))};const w=window.open;window.open=function(u){return w.call(this,e(u),...Array.prototype.slice.call(arguments,1))}})();</script>`;

function rewriteHtml(html, base) {
  let out = html.replace(/\b(href|src|action)\s*=\s*(?:(["'])(.*?)\2|([^\s"'=<>`]+))/gi, (all, attr, quote, quoted, bare) => {
    const value = quote ? quoted : bare;
    const rewritten = proxied(value, base);
    return `${attr}=${quote || ''}${rewritten}${quote || ''}`;
  });
  out = out.replace(/\bsrcset\s*=\s*(?:(["'])(.*?)\1|([^\s"'=<>`]+))/gi, (all, quote, quoted, bare) => {
    const value = quote ? quoted : bare;
    return `srcset=${quote || ''}${rewriteSrcset(value, base)}${quote || ''}`;
  });
  out = out.replace(/<meta\b[^>]*>/gi, (tag) => {
    if (!/\bhttp-equiv\s*=\s*(["']?)refresh\1/i.test(tag)) return tag;
    return tag.replace(/\bcontent\s*=\s*(["'])(.*?)\1/i, (all, quote, content) => {
      const rewritten = content.replace(/(url\s*=\s*)([^;\s]+)/i, (m, prefix, url) => prefix + proxied(url.replace(/["']/g, ''), base));
      return `content=${quote}${rewritten}${quote}`;
    });
  });
  out = out.replace(/<head(\s[^>]*)?>/i, (tag) => `${tag}${CLIENT_HOOK}`);
  return out.includes(CLIENT_HOOK) ? out : `${CLIENT_HOOK}${out}`;
}

function cookieHeaderFor(session, hostname) {
  return [...session.cookies.entries()].filter(([domain]) => hostname === domain || hostname.endsWith(`.${domain}`))
    .flatMap(([, cookies]) => [...cookies.entries()].map(([name, value]) => `${name}=${value}`)).join('; ');
}

function saveCookies(session, hostname, setCookies) {
  for (const header of setCookies || []) {
    const [pair, ...attributes] = header.split(';');
    const separator = pair.indexOf('=');
    if (separator < 1) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    const domainAttribute = attributes.find((a) => /^\s*domain=/i.test(a));
    const domain = (domainAttribute ? domainAttribute.split('=').slice(1).join('').trim().replace(/^\./, '') : hostname).toLowerCase();
    if (!domain || (domain !== hostname && !hostname.endsWith(`.${domain}`))) continue;
    if (!session.cookies.has(domain)) session.cookies.set(domain, new Map());
    if (/^\s*max-age=0\s*$/i.test(attributes.join(';')) || value === '') session.cookies.get(domain).delete(name);
    else session.cookies.get(domain).set(name, value);
  }
}

app.get('/api/clear-session', (req, res) => {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)proxy_sid=([^;]+)/);
  if (match) sessions.delete(match[1]);
  res.clearCookie('proxy_sid');
  res.json({ ok: true });
});

app.get('/proxy', async (req, res) => {
  try {
    const target = decodeUrl(req.query.url);
    await assertSafeTarget(target, req);
    const { session } = getSession(req, res);
    const headers = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', 'accept': req.get('accept') || '*/*', 'accept-language': req.get('accept-language') || 'en-US,en;q=0.9' };
    const storedCookies = cookieHeaderFor(session, target.hostname.toLowerCase());
    if (storedCookies) headers.cookie = storedCookies;
    const upstream = await fetch(target, { headers, redirect: 'manual', signal: AbortSignal.timeout(25000) });
    saveCookies(session, target.hostname.toLowerCase(), typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : []);
    for (const [key, value] of upstream.headers) if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase()) && key.toLowerCase() !== 'location' && key.toLowerCase() !== 'set-cookie') res.setHeader(key, value);
    if ([301, 302, 307, 308].includes(upstream.status) && upstream.headers.get('location')) {
      const location = new URL(upstream.headers.get('location'), target).href;
      res.setHeader('location', `/proxy?url=${encodeUrl(location)}`);
    }
    const type = upstream.headers.get('content-type') || '';
    res.status(upstream.status);
    if (/text\/html|application\/xhtml\+xml/i.test(type)) return res.send(rewriteHtml(await upstream.text(), target));
    if (/text\/css/i.test(type)) return res.send(rewriteCss(await upstream.text(), target));
    if (!upstream.body) return res.end();
    const { Readable } = require('stream');
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    const status = /gesperrt|selbst|URL|HTTP\(S\)|Nur Poki/i.test(error.message) ? 400 : 502;
    res.status(status).type('text/plain').send(`Proxy-Fehler: ${error.message}`);
  }
});

setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL;
  for (const [id, session] of sessions) if (session.lastUsed < cutoff) sessions.delete(id);
}, 10 * 60 * 1000).unref();

app.listen(PORT, () => console.log(`Glass Proxy listening on http://localhost:${PORT}`));
