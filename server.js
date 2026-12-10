const crypto = require('crypto');
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const dnsPromises = dns.promises;
const http = require('http');
const https = require('https');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_TTL = 60 * 60 * 1000;
const MAX_SESSIONS = 500;
const DNS_CACHE_TTL = 60 * 1000;

const sessions = new Map();
const dnsCache = new Map();

const HOP_BY_HOP_REQ_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'accept-encoding',
  'cookie',
  'origin',
  'referer',
  'x-proxy-cookies',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'cf-connecting-ip',
  'cf-ray',
  'cf-visitor',
  'true-client-ip'
]);

const STRIP_RES_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-encoding',
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'permissions-policy',
  'strict-transport-security',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-expose-headers',
  'location',
  'set-cookie'
]);

app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', maxAge: '1h' }));
app.use(express.raw({ type: '*/*', limit: '25mb' }));

function encodeUrl(value) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function decodeUrl(value) {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error('Ungültige URL-Kodierung.');
  }
  const decoded = Buffer.from(value, 'base64url').toString('utf8');
  const target = new URL(decoded);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(target.protocol)) {
    throw new Error('Nur HTTP(S)/WS(S)-URLs sind erlaubt.');
  }
  return target;
}

function getSession(req, res) {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)proxy_sid=([^;]+)/);
  let id = match && match[1];
  if (!id || !sessions.has(id)) {
    if (sessions.size >= MAX_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey) sessions.delete(oldestKey);
    }
    id = crypto.randomBytes(24).toString('hex');
    sessions.set(id, { lastUsed: Date.now(), cookies: new Map(), lastBase: null });
    if (res) {
      res.cookie('proxy_sid', id, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: SESSION_TTL
      });
    }
  }
  const session = sessions.get(id);
  session.lastUsed = Date.now();
  return { id, session };
}

function isPrivateAddress(address) {
  const lower = address.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);

  if (net.isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }

  if (net.isIP(address) === 6) {
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('ff')
    );
  }
  return true;
}

async function assertSafeTarget(target, req) {
  const hostname = target.hostname.toLowerCase();

  const requestHosts = [req.hostname || '', req.headers['x-forwarded-host'] || '', req.headers.host || '']
    .map((host) => String(host).split(',')[0].split(':')[0].trim().toLowerCase())
    .filter(Boolean);
  const configuredHost = (process.env.PUBLIC_HOST || '')
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase();

  if (
    hostname === 'localhost' ||
    requestHosts.includes(hostname) ||
    (configuredHost && hostname === configuredHost)
  ) {
    throw new Error('Der Proxy darf sich nicht selbst aufrufen.');
  }

  const cached = dnsCache.get(hostname);
  if (cached && cached.expires > Date.now()) {
    if (!cached.safe) throw new Error('Lokale oder private Netzwerkadressen sind gesperrt.');
    return;
  }

  const records = await dnsPromises.lookup(hostname, { all: true, verbatim: true });
  const safe = records.length > 0 && !records.some((record) => isPrivateAddress(record.address));
  if (dnsCache.size > 2000) dnsCache.clear();
  dnsCache.set(hostname, { safe, expires: Date.now() + DNS_CACHE_TTL });

  if (!safe) {
    throw new Error('Lokale oder private Netzwerkadressen sind gesperrt.');
  }
}

function extractRefererTarget(req) {
  const rawRef = req.get('referer');
  if (!rawRef) return null;
  try {
    const refUrl = new URL(rawRef);
    const encoded = refUrl.searchParams.get('url');
    if (encoded) return decodeUrl(encoded);
  } catch (_) {}
  return null;
}

function isRewritable(value) {
  if (!value) return false;
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith('/proxy?url=') &&
    !/^(?:#|data:|javascript:|mailto:|tel:|about:|blob:)/i.test(trimmed)
  );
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
  return srcset
    .split(',')
    .map((candidate) => {
      const bits = candidate.trim().split(/\s+/);
      if (!bits.length || !bits[0]) return candidate;
      bits[0] = proxied(bits[0], base);
      return bits.join(' ');
    })
    .join(', ');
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

// Sicherer Single-Pass-Scanner: überspringt Strings, Template-Literals, Kommentare & Regexes
function rewriteJs(code) {
  const len = code.length;
  let out = '';
  let lastFlush = 0;
  let i = 0;
  let prevTokenChar = ';';

  const isIdentStart = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
  const isIdentPart = (c) => isIdentStart(c) || (c >= 48 && c <= 57);

  const canPrecedeRegex = (ch) =>
    ch === '(' || ch === '[' || ch === '{' || ch === ',' || ch === ';' || ch === ':' ||
    ch === '=' || ch === '!' || ch === '&' || ch === '|' || ch === '?' || ch === '~' ||
    ch === '^' || ch === '+' || ch === '-' || ch === '*' || ch === '%' || ch === '<' ||
    ch === '>' || ch === '\n';

  while (i < len) {
    const c = code.charCodeAt(i);

    // Strings: '...' oder "..."
    if (c === 39 || c === 34) {
      const quote = c;
      i++;
      while (i < len) {
        const sc = code.charCodeAt(i);
        if (sc === 92) {
          i += 2;
          continue;
        }
        i++;
        if (sc === quote) break;
      }
      prevTokenChar = '"';
      continue;
    }

    // Template-Literals: `...`
    if (c === 96) {
      i++;
      let depth = 0;
      while (i < len) {
        const tc = code.charCodeAt(i);
        if (tc === 92) {
          i += 2;
          continue;
        }
        if (tc === 36 && code.charCodeAt(i + 1) === 123) {
          depth++;
          i += 2;
          continue;
        }
        if (depth > 0 && tc === 125) {
          depth--;
          i++;
          continue;
        }
        i++;
        if (depth === 0 && tc === 96) break;
      }
      prevTokenChar = '`';
      continue;
    }

    // Kommentare & Regex-Literale
    if (c === 47) {
      const next = code.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < len && code.charCodeAt(i) !== 10) i++;
        continue;
      }
      if (next === 42) {
        i += 2;
        while (i < len && !(code.charCodeAt(i) === 42 && code.charCodeAt(i + 1) === 47)) i++;
        i += 2;
        continue;
      }
      if (canPrecedeRegex(prevTokenChar)) {
        i++;
        let inClass = false;
        while (i < len) {
          const rc = code.charCodeAt(i);
          if (rc === 92) {
            i += 2;
            continue;
          }
          if (rc === 91) inClass = true;
          else if (rc === 93) inClass = false;
          else if (rc === 47 && !inClass) {
            i++;
            while (i < len && isIdentStart(code.charCodeAt(i))) i++;
            break;
          } else if (rc === 10) {
            break;
          }
          i++;
        }
        prevTokenChar = '/';
        continue;
      }
    }

    // Identifier prüfen
    if (isIdentStart(c)) {
      const start = i;
      while (i < len && isIdentPart(code.charCodeAt(i))) i++;
      const word = code.slice(start, i);

      if (
        prevTokenChar !== '.' &&
        (word === 'window' || word === 'self' || word === 'globalThis' || word === 'document' || word === 'top' || word === 'parent')
      ) {
        let j = i;
        while (j < len && (code.charCodeAt(j) === 32 || code.charCodeAt(j) === 9)) j++;
        if (code.charCodeAt(j) === 46) {
          let k = j + 1;
          while (k < len && (code.charCodeAt(k) === 32 || code.charCodeAt(k) === 9)) k++;
          const propStart = k;
          while (k < len && isIdentPart(code.charCodeAt(k))) k++;
          const prop = code.slice(propStart, k);
          if (!isIdentPart(code.charCodeAt(k))) {
            if (prop === 'location') {
              out += code.slice(lastFlush, propStart) + '__ploc';
              lastFlush = k;
              i = k;
              prevTokenChar = 'a';
              continue;
            }
            if ((word === 'window' || word === 'self' || word === 'globalThis') && (prop === 'top' || prop === 'parent')) {
              out += code.slice(lastFlush, propStart) + (prop === 'top' ? '__ptop' : '__pparent');
              lastFlush = k;
              i = k;
              prevTokenChar = 'a';
              continue;
            }
          }
        }
      } else if (prevTokenChar !== '.' && word === 'location') {
        let j = i;
        while (j < len && (code.charCodeAt(j) === 32 || code.charCodeAt(j) === 9)) j++;
        if (code.charCodeAt(j) === 46) {
          let k = j + 1;
          while (k < len && (code.charCodeAt(k) === 32 || code.charCodeAt(k) === 9)) k++;
          const propStart = k;
          while (k < len && isIdentPart(code.charCodeAt(k))) k++;
          const prop = code.slice(propStart, k);
          if (
            /^(?:href|pathname|search|hash|origin|hostname|host|protocol|port|assign|replace|reload|ancestorOrigins)$/.test(prop)
          ) {
            out += code.slice(lastFlush, start) + 'window.__ploc.' + prop;
            lastFlush = k;
            i = k;
            prevTokenChar = 'a';
            continue;
          }
        }
      }

      prevTokenChar = word === 'return' || word === 'typeof' || word === 'in' || word === 'of' || word === 'delete' || word === 'void' || word === 'new' || word === 'throw' || word === 'case' ? ';' : 'a';
      continue;
    }

    if (c > 32) {
      prevTokenChar = code[i];
    }
    i++;
  }

  if (lastFlush === 0) return code;
  out += code.slice(lastFlush);
  return out;
}

function buildClientHook(baseHref) {
  return `<script>(function(){
    const INIT_BASE = ${JSON.stringify(baseHref)};
    function install(win, startBase) {
      try {
        if (!win || win.__GLASS_PROXY__) return;
        win.__GLASS_PROXY__ = true;

        let proxyOrigin = '';
        try {
          if (win.location && win.location.origin && win.location.origin !== 'null') {
            proxyOrigin = win.location.origin;
          } else if (win.parent && win.parent.location && win.parent.location.origin !== 'null') {
            proxyOrigin = win.parent.location.origin;
          }
        } catch (_) {}
        const P = proxyOrigin + '/proxy?url=';
        let BASE = startBase;

        // Prüfen, ob dieses Fenster die Hauptseite im Proxy-Shell-Iframe ist
        let isTopProxied = true;
        try {
          if (win.parent && win.parent !== win && !win.parent.__IS_PROXY_SHELL__) {
            isTopProxied = false;
          }
        } catch (_) {}

        const decodeProxy = (raw) => {
          try {
            const u = new win.URL(raw, proxyOrigin || 'http://localhost');
            if (u.pathname === '/proxy' && u.searchParams.has('url')) {
              const b64 = u.searchParams.get('url').replace(/-/g, '+').replace(/_/g, '/');
              const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
              const bin = win.atob(padded);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              return new TextDecoder().decode(bytes);
            }
          } catch (_) {}
          return null;
        };

        const enc = (u) => {
          try {
            if (!u) return u;
            const raw = typeof u === 'string' ? u : (u instanceof win.URL ? u.href : String(u));
            const trimmed = raw.trim();
            if (!trimmed || trimmed.startsWith('/proxy?url=') || trimmed.startsWith(P) || /^(?:#|data:|blob:|javascript:|mailto:|about:)/i.test(trimmed)) return raw;
            if (decodeProxy(trimmed)) return raw;
            let resolved = new win.URL(trimmed, BASE);
            if (proxyOrigin && resolved.origin === proxyOrigin && resolved.pathname !== '/proxy') {
              resolved = new win.URL(resolved.pathname + resolved.search + resolved.hash, new win.URL(BASE).origin);
            }
            if (!/^https?:$/.test(resolved.protocol)) return raw;
            const bytes = new TextEncoder().encode(resolved.href);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            const b64 = win.btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
            return P + b64;
          } catch (_) {
            return u;
          }
        };

        const encWs = (u) => {
          try {
            const raw = String(u || '').trim();
            if (!raw || raw.includes('/proxy-ws?url=')) return raw;
            const resolved = new win.URL(raw, BASE);
            if (!/^wss?:$/.test(resolved.protocol)) return raw;
            const wsProto = (proxyOrigin.startsWith('https:') ? 'wss:' : 'ws:');
            const bytes = new TextEncoder().encode(resolved.href);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            const b64 = win.btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
            return wsProto + '//' + new win.URL(proxyOrigin).host + '/proxy-ws?url=' + b64;
          } catch (_) {
            return u;
          }
        };

        win.__penc = enc;

        // ancestorOrigins nachbilden (wichtig für CrazyGames & Poki SDK)
        const getAncestors = () => {
          const list = [];
          if (!isTopProxied) {
            try {
              if (win.parent && win.parent.__ploc) list.push(win.parent.__ploc.origin);
            } catch (_) {}
          }
          list.item = (idx) => list[idx] || null;
          list.contains = (s) => list.includes(s);
          return list;
        };

        // Virtuelles Location-Objekt
        const ploc = {
          get location() { return ploc; },
          get href() { return BASE; },
          set href(v) { win.location.href = enc(v); },
          get origin() { return new win.URL(BASE).origin; },
          get protocol() { return new win.URL(BASE).protocol; },
          get host() { return new win.URL(BASE).host; },
          get hostname() { return new win.URL(BASE).hostname; },
          get port() { return new win.URL(BASE).port; },
          get pathname() { return new win.URL(BASE).pathname; },
          set pathname(v) { const u = new win.URL(BASE); u.pathname = v; win.location.href = enc(u.href); },
          get search() { return new win.URL(BASE).search; },
          set search(v) { const u = new win.URL(BASE); u.search = v; win.location.href = enc(u.href); },
          get hash() { return win.location.hash; },
          set hash(v) { win.location.hash = v; },
          get ancestorOrigins() { return getAncestors(); },
          assign(v) { win.location.assign(enc(v)); },
          replace(v) { win.location.replace(enc(v)); },
          reload(f) { win.location.reload(f); },
          toString() { return BASE; }
        };

        Object.defineProperty(win, '__ploc', {
          configurable: true,
          get() { return ploc; },
          set(v) { win.location.href = enc(v); }
        });

        Object.defineProperty(win, '__pparent', {
          configurable: true,
          get() { return isTopProxied ? win : win.parent; }
        });

        Object.defineProperty(win, '__ptop', {
          configurable: true,
          get() {
            if (isTopProxied) return win;
            try { return win.parent.__ptop || win.parent; } catch (_) { return win; }
          }
        });

        try {
          Object.defineProperty(win, 'origin', {
            configurable: true,
            get() { return new win.URL(BASE).origin; }
          });
        } catch (_) {}

        if (win.Document && win.Document.prototype) {
          Object.defineProperty(win.Document.prototype, '__ploc', {
            configurable: true,
            get() { return ploc; },
            set(v) { win.location.href = enc(v); }
          });
          for (const prop of ['URL', 'documentURI', 'baseURI']) {
            try {
              Object.defineProperty(win.Document.prototype, prop, {
                configurable: true,
                get() { return BASE; }
              });
            } catch (_) {}
          }
          try {
            Object.defineProperty(win.Document.prototype, 'domain', {
              configurable: true,
              get() { return new win.URL(BASE).hostname; },
              set() {}
            });
          } catch (_) {}
        }

        try {
          Object.defineProperty(win.document, 'referrer', {
            configurable: true,
            get() {
              if (!isTopProxied) {
                try { if (win.parent && win.parent.__ploc) return win.parent.__ploc.href; } catch (_) {}
              }
              return new win.URL(BASE).origin + '/';
            }
          });
        } catch (_) {}

        if (win.navigator && win.navigator.serviceWorker) {
          try {
            win.navigator.serviceWorker.register = () => Promise.resolve({});
          } catch (_) {}
        }

        // Client-seitige Cookies (z. B. GDPR-Consent) synchronisieren
        const cookieStore = new Map();
        const origCookieDesc = Object.getOwnPropertyDescriptor(win.Document.prototype, 'cookie');
        if (origCookieDesc && origCookieDesc.get && origCookieDesc.set) {
          Object.defineProperty(win.document, 'cookie', {
            configurable: true,
            get() {
              const native = origCookieDesc.get.call(win.document);
              const merged = new Map();
              for (const part of native.split(';')) {
                const eq = part.indexOf('=');
                if (eq > 0) merged.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
              }
              for (const [k, v] of cookieStore) merged.set(k, v);
              return [...merged.entries()].map(([k, v]) => k + '=' + v).join('; ');
            },
            set(val) {
              origCookieDesc.set.call(win.document, val);
              const first = String(val).split(';')[0];
              const eq = first.indexOf('=');
              if (eq > 0) {
                const k = first.slice(0, eq).trim();
                const v = first.slice(eq + 1).trim();
                if (/max-age\s*=\s*0/i.test(String(val))) cookieStore.delete(k);
                else cookieStore.set(k, v);
              }
            }
          });
        }

        // postMessage Origin-Spoofing für Spiel-SDKs (PokiSDK / CrazyGamesSDK)
        const origPostMessage = win.postMessage.bind(win);
        win.postMessage = function(message, targetOrigin, transfer) {
          const myOrigin = new win.URL(BASE).origin;
          const wrapped = { __glass_msg: true, origin: myOrigin, data: message };
          const safeTarget = (!targetOrigin || targetOrigin === '*') ? '*' : (proxyOrigin || '*');
          return transfer ? origPostMessage(wrapped, safeTarget, transfer) : origPostMessage(wrapped, safeTarget);
        };

        const listenerMap = new WeakMap();
        const wrapMsgListener = (fn) => {
          if (typeof fn !== 'function') return fn;
          if (listenerMap.has(fn)) return listenerMap.get(fn);
          const wrapped = function(ev) {
            if (ev && ev.data && typeof ev.data === 'object' && ev.data.__glass_msg) {
              const spoofedOrigin = ev.data.origin;
              const realData = ev.data.data;
              const proxyEv = new Proxy(ev, {
                get(target, prop) {
                  if (prop === 'origin') return spoofedOrigin;
                  if (prop === 'data') return realData;
                  const val = Reflect.get(target, prop);
                  return typeof val === 'function' ? val.bind(target) : val;
                }
              });
              return fn.call(this, proxyEv);
            }
            return fn.call(this, ev);
          };
          listenerMap.set(fn, wrapped);
          return wrapped;
        };

        const origAddEvent = win.EventTarget.prototype.addEventListener;
        win.EventTarget.prototype.addEventListener = function(type, listener, options) {
          if (type === 'message' && listener) {
            listener = wrapMsgListener(listener);
          }
          return origAddEvent.call(this, type, listener, options);
        };

        const origRemoveEvent = win.EventTarget.prototype.removeEventListener;
        win.EventTarget.prototype.removeEventListener = function(type, listener, options) {
          if (type === 'message' && listener && listenerMap.has(listener)) {
            listener = listenerMap.get(listener);
          }
          return origRemoveEvent.call(this, type, listener, options);
        };

        // fetch / XHR / Worker / WebSocket / Beacon
        const origFetch = win.fetch;
        win.fetch = function(input, init) {
          const cookieStr = [...cookieStore.entries()].map(([k, v]) => k + '=' + v).join('; ');
          if (input instanceof win.Request) {
            const nextUrl = enc(input.url);
            const headers = new win.Headers(input.headers);
            if (cookieStr) headers.set('x-proxy-cookies', cookieStr);
            input = new win.Request(nextUrl, {
              method: input.method,
              headers,
              body: input.body,
              mode: 'cors',
              credentials: 'include',
              cache: input.cache,
              redirect: input.redirect,
              referrer: input.referrer
            });
            return origFetch.call(this, input, init);
          }
          const nextInit = Object.assign({}, init);
          if (cookieStr) {
            const h = new win.Headers(nextInit.headers || {});
            h.set('x-proxy-cookies', cookieStr);
            nextInit.headers = h;
          }
          return origFetch.call(this, enc(input), nextInit);
        };

        const origOpen = win.XMLHttpRequest.prototype.open;
        win.XMLHttpRequest.prototype.open = function(method, url, ...rest) {
          const res = origOpen.call(this, method, enc(url), ...rest);
          try {
            const cookieStr = [...cookieStore.entries()].map(([k, v]) => k + '=' + v).join('; ');
            if (cookieStr) this.setRequestHeader('x-proxy-cookies', cookieStr);
          } catch (_) {}
          return res;
        };

        const origWinOpen = win.open;
        win.open = function(url, ...rest) {
          return origWinOpen.call(this, enc(url), ...rest);
        };

        if (win.Worker) {
          const OrigWorker = win.Worker;
          win.Worker = function(scriptURL, options) {
            return new OrigWorker(enc(scriptURL), options);
          };
          win.Worker.prototype = OrigWorker.prototype;
        }

        if (win.WebSocket) {
          const OrigWS = win.WebSocket;
          win.WebSocket = function(url, protocols) {
            const proxiedWs = encWs(url);
            return protocols !== undefined ? new OrigWS(proxiedWs, protocols) : new OrigWS(proxiedWs);
          };
          win.WebSocket.prototype = OrigWS.prototype;
          win.WebSocket.CONNECTING = OrigWS.CONNECTING;
          win.WebSocket.OPEN = OrigWS.OPEN;
          win.WebSocket.CLOSING = OrigWS.CLOSING;
          win.WebSocket.CLOSED = OrigWS.CLOSED;
        }

        if (win.navigator && win.navigator.sendBeacon) {
          const origBeacon = win.navigator.sendBeacon.bind(win.navigator);
          win.navigator.sendBeacon = function(url, data) {
            return origBeacon(enc(url), data);
          };
        }

        // DOM-Elemente & dynamische Iframes
        const patchProp = (Proto, prop) => {
          if (!Proto) return;
          const desc = Object.getOwnPropertyDescriptor(Proto, prop);
          if (!desc || !desc.set) return;
          Object.defineProperty(Proto, prop, {
            configurable: true,
            enumerable: desc.enumerable,
            get: desc.get,
            set(val) {
              return desc.set.call(this, enc(val));
            }
          });
        };

        patchProp(win.HTMLScriptElement && HTMLScriptElement.prototype, 'src');
        patchProp(win.HTMLIFrameElement && HTMLIFrameElement.prototype, 'src');
        patchProp(win.HTMLImageElement && HTMLImageElement.prototype, 'src');
        patchProp(win.HTMLSourceElement && HTMLSourceElement.prototype, 'src');
        patchProp(win.HTMLMediaElement && HTMLMediaElement.prototype, 'src');
        patchProp(win.HTMLEmbedElement && HTMLEmbedElement.prototype, 'src');
        patchProp(win.HTMLLinkElement && HTMLLinkElement.prototype, 'href');

        if (win.HTMLIFrameElement && win.HTMLIFrameElement.prototype) {
          const cwDesc = Object.getOwnPropertyDescriptor(win.HTMLIFrameElement.prototype, 'contentWindow');
          if (cwDesc && cwDesc.get) {
            Object.defineProperty(win.HTMLIFrameElement.prototype, 'contentWindow', {
              configurable: true,
              get() {
                const cw = cwDesc.get.call(this);
                try { if (cw && !cw.__GLASS_PROXY__) install(cw, BASE); } catch (_) {}
                return cw;
              }
            });
          }
          const cdDesc = Object.getOwnPropertyDescriptor(win.HTMLIFrameElement.prototype, 'contentDocument');
          if (cdDesc && cdDesc.get) {
            Object.defineProperty(win.HTMLIFrameElement.prototype, 'contentDocument', {
              configurable: true,
              get() {
                const cd = cdDesc.get.call(this);
                try { if (cd && cd.defaultView && !cd.defaultView.__GLASS_PROXY__) install(cd.defaultView, BASE); } catch (_) {}
                return cd;
              }
            });
          }
        }

        const origSetAttr = win.Element.prototype.setAttribute;
        win.Element.prototype.setAttribute = function(name, value) {
          const lower = String(name).toLowerCase();
          if (lower === 'integrity' || lower === 'nonce' || lower === 'sandbox') return;
          if (lower === 'src' || lower === 'href' || lower === 'action' || lower === 'poster') {
            value = enc(value);
          } else if (lower === 'srcset' && typeof value === 'string') {
            value = value.split(',').map((c) => {
              const p = c.trim().split(/\\s+/);
              if (p[0]) p[0] = enc(p[0]);
              return p.join(' ');
            }).join(', ');
          }
          return origSetAttr.call(this, name, value);
        };

        // SPA History-Navigation (Next.js / React Router)
        const handleHistory = (orig) => {
          return function(state, title, url) {
            if (url != null) {
              try {
                const raw = String(url);
                let targetHref = decodeProxy(raw);
                if (!targetHref) {
                  let resolved = new win.URL(raw, BASE);
                  if (proxyOrigin && resolved.origin === proxyOrigin && resolved.pathname !== '/proxy') {
                    resolved = new win.URL(resolved.pathname + resolved.search + resolved.hash, new win.URL(BASE).origin);
                  }
                  if (resolved.pathname === '/proxy') {
                    return orig.call(this, state, title, win.location.pathname + win.location.search);
                  }
                  if (/^https?:$/.test(resolved.protocol)) targetHref = resolved.href;
                }
                if (targetHref) {
                  BASE = targetHref;
                  url = enc(BASE);
                  try {
                    if (isTopProxied && win.parent && win.parent !== win) {
                      win.parent.postMessage({ type: 'proxy:url', url: BASE }, '*');
                    }
                  } catch (_) {}
                }
              } catch (_) {}
            }
            return orig.call(this, state, title, url);
          };
        };

        win.history.pushState = handleHistory(win.history.pushState);
        win.history.replaceState = handleHistory(win.history.replaceState);
      } catch (_) {}
    }
    install(window, INIT_BASE);
  })();</script>`;
}

function rewriteMarkupChunk(chunk, base) {
  let out = chunk.replace(/<meta\b[^>]*http-equiv\s*=\s*(["']?)content-security-policy\1[^>]*>/gi, '');
  out = out.replace(/\s+(?:integrity|nonce|sandbox)\s*=\s*(?:(["']).*?\1|[^\s"'=<>`]+)/gi, '');

  out = out.replace(/\b(href|src|action|poster)\s*=\s*(?:(["'])(.*?)\2|([^\s"'=<>`]+))/gi, (all, attr, quote, quoted, bare) => {
    const value = quote ? quoted : bare;
    const rewritten = proxied(value, base);
    return `${attr}=${quote || ''}${rewritten}${quote || ''}`;
  });

  out = out.replace(/\b(srcset|imagesrcset)\s*=\s*(?:(["'])(.*?)\2|([^\s"'=<>`]+))/gi, (all, attr, quote, quoted, bare) => {
    const value = quote ? quoted : bare;
    return `${attr}=${quote || ''}${rewriteSrcset(value, base)}${quote || ''}`;
  });

  out = out.replace(/<meta\b[^>]*>/gi, (tag) => {
    if (!/\bhttp-equiv\s*=\s*(["']?)refresh\1/i.test(tag)) return tag;
    return tag.replace(/\bcontent\s*=\s*(["'])(.*?)\1/i, (all, quote, content) => {
      const rewritten = content.replace(/(url\s*=\s*)([^;\s]+)/i, (m, prefix, url) => prefix + proxied(url.replace(/["']/g, ''), base));
      return `content=${quote}${rewritten}${quote}`;
    });
  });

  return out;
}

function rewriteHtml(html, target) {
  let effectiveBase = target;
  const baseMatch = html.match(/<base\b[^>]*\bhref\s*=\s*(?:(["'])(.*?)\1|([^\s"'=<>`]+))[^>]*>/i);
  if (baseMatch) {
    try {
      effectiveBase = new URL((baseMatch[2] || baseMatch[3]).trim(), target);
    } catch (_) {}
  }

  const parts = html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/gi);
  let out = parts
    .map((part) => {
      if (/^<script\b/i.test(part)) {
        return part.replace(/^<script\b([^>]*)>([\s\S]*?)<\/script>$/i, (_, attrs, body) => {
          const cleanAttrs = attrs
            .replace(/\s+(?:integrity|nonce)\s*=\s*(?:(["']).*?\1|[^\s"'=<>`]+)/gi, '')
            .replace(/\bsrc\s*=\s*(?:(["'])(.*?)\1|([^\s"'=<>`]+))/i, (all, quote, quoted, bare) => {
              const val = quote ? quoted : bare;
              return `src=${quote || ''}${proxied(val, effectiveBase)}${quote || ''}`;
            });
          const rewrittenBody = body.trim() ? rewriteJs(body) : body;
          return `<script${cleanAttrs}>${rewrittenBody}</script>`;
        });
      }
      if (/^<style\b/i.test(part)) {
        return part.replace(/^<style\b([^>]*)>([\s\S]*?)<\/style>$/i, (_, attrs, css) => {
          return `<style${attrs}>${rewriteCss(css, effectiveBase)}</style>`;
        });
      }
      return rewriteMarkupChunk(part, effectiveBase);
    })
    .join('');

  out = out.replace(/<base\b[^>]*>/gi, '');

  const hook = buildClientHook(effectiveBase.href);
  if (/<head(\s[^>]*)?>/i.test(out)) {
    out = out.replace(/<head(\s[^>]*)?>/i, (tag) => `${tag}${hook}`);
  } else {
    out = `${hook}${out}`;
  }
  return out;
}

function cookieHeaderFor(session, hostname) {
  return [...session.cookies.entries()]
    .filter(([domain]) => hostname === domain || hostname.endsWith(`.${domain}`))
    .flatMap(([, cookies]) => [...cookies.entries()].map(([name, value]) => `${name}=${value}`))
    .join('; ');
}

function saveCookies(session, hostname, setCookies) {
  for (const header of setCookies || []) {
    const [pair, ...attributes] = header.split(';');
    const separator = pair.indexOf('=');
    if (separator < 1) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    const domainAttr = attributes.find((a) => /^\s*domain=/i.test(a));
    const domain = (domainAttr ? domainAttr.split('=').slice(1).join('').trim().replace(/^\./, '') : hostname).toLowerCase();
    if (!domain || (domain !== hostname && !hostname.endsWith(`.${domain}`))) continue;

    if (!session.cookies.has(domain)) session.cookies.set(domain, new Map());
    const isExpired = attributes.some((a) => {
      if (/^\s*max-age\s*=\s*0\s*$/i.test(a)) return true;
      const exp = a.match(/^\s*expires\s*=\s*(.+)$/i);
      return exp ? Date.parse(exp[1]) <= Date.now() : false;
    });

    if (isExpired || value === '') {
      session.cookies.get(domain).delete(name);
    } else {
      session.cookies.get(domain).set(name, value);
    }
  }
}

function sendCompressed(req, res, body, contentType) {
  res.type(contentType);
  const acceptEncoding = req.get('accept-encoding') || '';
  if (/\bgzip\b/i.test(acceptEncoding) && Buffer.byteLength(body) > 1024) {
    res.setHeader('content-encoding', 'gzip');
    return res.send(zlib.gzipSync(body));
  }
  return res.send(body);
}

function applyCorsHeaders(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
  res.setHeader('access-control-allow-headers', '*');
  res.setHeader('access-control-expose-headers', '*');
}

async function handleProxyRequest(req, res, target, session) {
  await assertSafeTarget(target, req);
  applyCorsHeaders(res);

  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') {
    return res.status(204).end();
  }

  const refTarget = extractRefererTarget(req);
  const referer = refTarget ? refTarget.href : target.origin + '/';

  const headers = {
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'accept': req.get('accept') || '*/*',
    'accept-language': req.get('accept-language') || 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
    'referer': referer
  };

  for (const [key, value] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if (!HOP_BY_HOP_REQ_HEADERS.has(lower) && !headers[lower] && typeof value === 'string') {
      headers[lower] = value;
    }
  }

  if (method !== 'GET' && method !== 'HEAD') {
    try {
      headers['origin'] = new URL(referer).origin;
    } catch (_) {
      headers['origin'] = target.origin;
    }
  }

  const storedCookies = cookieHeaderFor(session, target.hostname.toLowerCase());
  const clientCookies = req.get('x-proxy-cookies') || '';
  const combinedCookies = [storedCookies, clientCookies].filter(Boolean).join('; ');
  if (combinedCookies) headers.cookie = combinedCookies;

  const fetchOptions = {
    method,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(30000)
  };

  if (!['GET', 'HEAD'].includes(method) && Buffer.isBuffer(req.body) && req.body.length > 0) {
    fetchOptions.body = req.body;
  }

  const upstream = await fetch(target, fetchOptions);

  saveCookies(
    session,
    target.hostname.toLowerCase(),
    typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : []
  );

  for (const [key, value] of upstream.headers) {
    if (!STRIP_RES_HEADERS.has(key.toLowerCase())) {
      res.setHeader(key, value);
    }
  }

  if ([301, 302, 303, 307, 308].includes(upstream.status) && upstream.headers.get('location')) {
    const location = new URL(upstream.headers.get('location'), target).href;
    res.setHeader('location', `/proxy?url=${encodeUrl(location)}`);
  }

  const type = upstream.headers.get('content-type') || '';
  res.status(upstream.status);

  if (method === 'HEAD' || upstream.status === 204 || upstream.status === 304 || !upstream.body) {
    return res.end();
  }

  if (/text\/html|application\/xhtml\+xml/i.test(type)) {
    session.lastBase = target.href;
    const html = rewriteHtml(await upstream.text(), target);
    return sendCompressed(req, res, html, type);
  }

  if (/text\/css/i.test(type)) {
    const css = rewriteCss(await upstream.text(), target);
    return sendCompressed(req, res, css, type);
  }

  if (/javascript|ecmascript/i.test(type)) {
    const js = rewriteJs(await upstream.text());
    return sendCompressed(req, res, js, type);
  }

  Readable.fromWeb(upstream.body).pipe(res);
}

app.get('/api/clear-session', (req, res) => {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)proxy_sid=([^;]+)/);
  if (match) sessions.delete(match[1]);
  res.clearCookie('proxy_sid');
  res.json({ ok: true });
});

app.all('/proxy', async (req, res) => {
  try {
    const target = decodeUrl(req.query.url);
    const { session } = getSession(req, res);
    await handleProxyRequest(req, res, target, session);
  } catch (error) {
    if (res.headersSent) return res.end();
    const status = /gesperrt|selbst|URL|HTTP\(S\)/i.test(error.message) ? 400 : 502;
    res.status(status).type('text/plain').send(`Proxy-Fehler: ${error.message}`);
  }
});

// Fallback für relative Root-Requests (z. B. /_next/static/..., /api/..., /Build/...)
app.use(async (req, res) => {
  try {
    const { session } = getSession(req, res);
    const base = extractRefererTarget(req) || (session.lastBase ? new URL(session.lastBase) : null);
    if (!base) {
      return res.status(404).type('text/plain').send('Nicht gefunden.');
    }
    const target = new URL(req.originalUrl, base.origin);
    await handleProxyRequest(req, res, target, session);
  } catch (error) {
    if (res.headersSent) return res.end();
    res.status(502).type('text/plain').send(`Proxy-Fehler: ${error.message}`);
  }
});

setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL;
  for (const [id, session] of sessions) {
    if (session.lastUsed < cutoff) sessions.delete(id);
  }
}, 10 * 60 * 1000).unref();

const server = http.createServer(app);

// WebSocket-Tunnel für Echtzeit-Multiplayer-Spiele (ws / wss)
server.on('upgrade', async (req, clientSocket, head) => {
  try {
    const reqUrl = new URL(req.url, 'http://localhost');
    if (reqUrl.pathname !== '/proxy-ws') {
      clientSocket.destroy();
      return;
    }
    const target = decodeUrl(reqUrl.searchParams.get('url'));
    await assertSafeTarget(target, req);

    const isSecure = target.protocol === 'wss:' || target.protocol === 'https:';
    const transport = isSecure ? https : http;
    const defaultPort = isSecure ? 443 : 80;

    const proxyHeaders = { ...req.headers };
    delete proxyHeaders.host;
    delete proxyHeaders['x-forwarded-for'];
    delete proxyHeaders['x-forwarded-host'];
    delete proxyHeaders['x-forwarded-proto'];
    proxyHeaders.host = target.host;
    proxyHeaders.origin = (isSecure ? 'https://' : 'http://') + target.host;

    const upstreamReq = transport.request({
      hostname: target.hostname,
      port: target.port || defaultPort,
      path: target.pathname + target.search,
      method: 'GET',
      headers: proxyHeaders
    });

    upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
      let rawHeaders = `HTTP/1.1 101 Switching Protocols\r\n`;
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        if (Array.isArray(v)) {
          for (const item of v) rawHeaders += `${k}: ${item}\r\n`;
        } else if (v !== undefined) {
          rawHeaders += `${k}: ${v}\r\n`;
        }
      }
      rawHeaders += '\r\n';
      clientSocket.write(rawHeaders);
      if (head && head.length) upstreamSocket.write(head);
      if (upstreamHead && upstreamHead.length) clientSocket.write(upstreamHead);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);

      upstreamSocket.on('error', () => clientSocket.destroy());
      clientSocket.on('error', () => upstreamSocket.destroy());
    });

    upstreamReq.on('response', () => clientSocket.destroy());
    upstreamReq.on('error', () => clientSocket.destroy());
    upstreamReq.end();
  } catch (_) {
    clientSocket.destroy();
  }
});

server.listen(PORT, () => console.log(`Glass Proxy listening on http://localhost:${PORT}`));

