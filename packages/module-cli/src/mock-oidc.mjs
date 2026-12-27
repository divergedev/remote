// SPDX-License-Identifier: Apache-2.0
import crypto from 'node:crypto';
import http from 'node:http';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export function assertLoopbackHost(host) {
  const norm = String(host || '127.0.0.1').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!LOOPBACK_HOSTS.has(norm)) {
    throw new Error(`Refusing non-loopback --oidc-host "${host}" (allowed: 127.0.0.1, localhost, ::1).`);
  }
  return norm;
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function makeRsaEntry(kid) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    kid,
    privateKey,
    jwk: {
      kty: 'RSA',
      kid,
      use: 'sig',
      alg: 'RS256',
      n: jwk.n,
      e: jwk.e,
    },
  };
}

/**
 * Starts an ephemeral 127.0.0.1-only RS256 OIDC Discovery + JWKS server for
 * offline conformance testing and local module development.
 */
export async function startMockOidcServer({ host = '127.0.0.1', port = 0 } = {}) {
  const safeHost = assertLoopbackHost(host);
  let seq = 1;
  let active = makeRsaEntry(`mock-k${seq}`);
  let issuer = '';

  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/.well-known/openid-configuration') {
      res.writeHead(200);
      res.end(
        JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/jwks`,
          id_token_signing_alg_values_supported: ['RS256'],
        }),
      );
      return;
    }
    if (urlPath === '/jwks') {
      res.writeHead(200);
      res.end(JSON.stringify({ keys: [active.jwk] }));
      return;
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, safeHost, resolve);
  });

  const addr = server.address();
  const displayHost = safeHost === '::1' ? '[::1]' : safeHost;
  issuer = `http://${displayHost}:${addr.port}`;

  return {
    issuer,
    port: addr.port,
    rotateKey() {
      seq += 1;
      active = makeRsaEntry(`mock-k${seq}`);
      return active.kid;
    },
    mintToken({
      sub = 'alice',
      email = 'alice@example.com',
      aud = 'remote-cli-test',
      authTime = Math.floor(Date.now() / 1000),
      amr = ['pwd'],
      acr = '',
      expSeconds = 3600,
    } = {}) {
      const now = Math.floor(Date.now() / 1000);
      const header = { alg: 'RS256', typ: 'JWT', kid: active.kid };
      const payload = {
        iss: issuer,
        aud,
        sub,
        email,
        iat: now,
        exp: now + expSeconds,
        ...(authTime !== null && authTime !== undefined ? { auth_time: authTime } : {}),
        ...(amr ? { amr } : {}),
        ...(acr ? { acr } : {}),
      };
      const signed = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
      const sig = crypto.sign('RSA-SHA256', Buffer.from(signed), active.privateKey).toString('base64url');
      return `${signed}.${sig}`;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
