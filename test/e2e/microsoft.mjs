// A stand-in for Microsoft sign-in and the few Graph calls MonInvoice makes.
import { createHash } from 'node:crypto';

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*, authorization, content-type',
  'Access-Control-Allow-Methods': '*',
};

export class Microsoft {
  upn = 'Niv@vanishlaw.com';
  folders = new Set();
  files = [];
  /** 'down' drops connections; a number answers uploads with that status. */
  uploads = 'ok';
  refreshTokenExpired = false;
  signIns = 0;
  scopes = new Set();
  unexpected = [];
  #requests = new Map();

  async attach(context) {
    await context.route('https://login.microsoftonline.com/**', (route) => this.#login(route));
    await context.route('https://graph.microsoft.com/**', (route) => this.#graph(route));
  }

  #json(route, status, body, headers = {}) {
    return route.fulfill({ status, headers: { ...CORS, ...headers }, json: body });
  }

  #login(route) {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/authorize')) {
      this.signIns++;
      const query = url.searchParams;
      if (query.get('code_challenge_method') !== 'S256') this.unexpected.push('sign-in without PKCE');
      query.get('scope').split(' ').forEach((scope) => this.scopes.add(scope));
      const code = `code-${this.signIns}`;
      this.#requests.set(code, { nonce: query.get('nonce'), challenge: query.get('code_challenge') });
      const answer = new URLSearchParams({ code, state: query.get('state') });
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<script>location.replace(${JSON.stringify(`${query.get('redirect_uri')}#${answer}`)})</script>`,
      });
    }
    if (url.pathname.endsWith('/token')) {
      const form = new URLSearchParams(request.postData());
      if (form.has('client_secret')) this.unexpected.push('client secret sent');
      if (form.get('grant_type') === 'refresh_token' && this.refreshTokenExpired) {
        return this.#json(route, 400, { error: 'invalid_grant', error_description: 'AADSTS700084: expired' });
      }
      const login = this.#requests.get(form.get('code'));
      if (login) {
        const challenge = createHash('sha256').update(form.get('code_verifier')).digest('base64url');
        if (challenge !== login.challenge) this.unexpected.push('PKCE verifier mismatch');
        this.refreshTokenExpired = false;
      }
      return this.#json(route, 200, this.#tokens(form.get('client_id'), login?.nonce));
    }
    return this.#json(route, 404, {});
  }

  #tokens(clientId, nonce) {
    const uid = createHash('md5').update(this.upn).digest('hex');
    const tenant = '22222222-2222-4222-8222-222222222222';
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      aud: clientId,
      iss: `https://login.microsoftonline.com/${tenant}/v2.0`,
      iat: now,
      nbf: now,
      exp: now + 3600,
      nonce,
      oid: uid,
      sub: uid,
      tid: tenant,
      preferred_username: this.upn,
      name: 'Test',
      signin_state: ['kmsi'],
      ver: '2.0',
    };
    return {
      token_type: 'Bearer',
      scope: 'User.Read Files.ReadWrite openid profile',
      expires_in: this.tokenLifetime ?? 3600,
      access_token: 'access',
      refresh_token: 'refresh',
      id_token: `${encode({ typ: 'JWT', alg: 'RS256' })}.${encode(claims)}.c2ln`,
      client_info: encode({ uid, utid: tenant }),
    };
  }

  #graph(route) {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (this.uploads === 'down') return route.abort('connectionfailed');
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname.replace('/v1.0', ''));
    const missing = () => this.#json(route, 404, { error: { code: 'itemNotFound', message: 'Not found' } });

    if (method === 'GET' && path === '/me') return this.#json(route, 200, { userPrincipalName: this.upn });

    const upload = /^\/me\/drive\/root:\/(.+)\/([^/]+):\/content$/.exec(path);
    if (method === 'PUT' && upload) {
      if (url.searchParams.get('@microsoft.graph.conflictBehavior') !== 'rename') {
        this.unexpected.push('upload without rename');
      }
      if (this.uploads !== 'ok') {
        return this.#json(route, this.uploads, { error: { code: 'refused', message: 'Refused' } });
      }
      const [, folder, wanted] = upload;
      if (!this.folders.has(folder)) return missing();
      let name = wanted;
      for (let n = 1; this.files.some((file) => file.name === name); n++) {
        name = wanted.replace(/(\.[^.]+)$/, ` ${n}$1`);
      }
      this.files.push({ folder, name, content: request.postDataBuffer() ?? Buffer.alloc(0) });
      return this.#json(route, 201, { id: name, name });
    }

    const create = /^\/me\/drive\/root(?::\/(.+):)?\/children$/.exec(path);
    if (method === 'POST' && create) {
      const { name } = request.postDataJSON();
      this.folders.add(create[1] ? `${create[1]}/${name}` : name);
      return this.#json(route, 201, { id: name, name });
    }

    const item = /^\/me\/drive\/root:\/(.+)$/.exec(path);
    if (method === 'GET' && item) {
      return this.folders.has(item[1]) ? this.#json(route, 200, { id: item[1] }) : missing();
    }
    this.unexpected.push(`${method} ${path}`);
    return this.#json(route, 400, {});
  }
}
