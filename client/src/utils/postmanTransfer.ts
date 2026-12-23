import {
  ApiType,
  Environment,
  HttpMethod,
  StudioCollection,
  StudioHeaderItem,
  StudioRequest
} from '../types';

const VALID_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function normalizeMethod(raw?: string): HttpMethod {
  const upper = (raw || 'GET').toUpperCase();
  return VALID_METHODS.includes(upper as HttpMethod) ? (upper as HttpMethod) : 'POST';
}

function sanitizeFilename(name: string): string {
  return (name || 'export')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'export';
}

export function triggerJsonDownload(data: any, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ============================================================================
// 1. POSTMAN COLLECTION IMPORT (v2.0 / v2.1)
// ============================================================================

export interface ParsedPostmanImport {
  collectionName: string;
  description?: string;
  requests: Array<Omit<StudioRequest, 'id' | 'collectionId'>>;
}

function extractPostmanUrl(urlField: any): string {
  if (!urlField) return '';
  if (typeof urlField === 'string') return urlField;
  if (urlField.raw) return String(urlField.raw);

  const protocol = urlField.protocol ? `${urlField.protocol}://` : '';
  const host = Array.isArray(urlField.host) ? urlField.host.join('.') : (urlField.host || '');
  const path = Array.isArray(urlField.path) ? `/${urlField.path.join('/')}` : (urlField.path || '');
  const queryArr = Array.isArray(urlField.query)
    ? urlField.query.filter((q: any) => !q.disabled && q.key).map((q: any) => `${q.key}=${q.value ?? ''}`)
    : [];
  const queryStr = queryArr.length > 0 ? `?${queryArr.join('&')}` : '';
  return `${protocol}${host}${path}${queryStr}`;
}

function extractPostmanAuthHeader(auth: any): StudioHeaderItem | null {
  if (!auth || !auth.type || auth.type === 'noauth' || auth.type === 'inherit') return null;
  if (auth.type === 'bearer' && Array.isArray(auth.bearer)) {
    const tokenItem = auth.bearer.find((b: any) => b.key === 'token');
    if (tokenItem?.value) {
      return {
        id: `auth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        key: 'Authorization',
        value: `Bearer ${tokenItem.value}`,
        enabled: true
      };
    }
  }
  if (auth.type === 'basic' && Array.isArray(auth.basic)) {
    const user = auth.basic.find((b: any) => b.key === 'username')?.value || '';
    const pass = auth.basic.find((b: any) => b.key === 'password')?.value || '';
    const encoded = typeof btoa === 'function' ? btoa(`${user}:${pass}`) : '';
    if (encoded) {
      return {
        id: `auth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        key: 'Authorization',
        value: `Basic ${encoded}`,
        enabled: true
      };
    }
  }
  if (auth.type === 'apikey' && Array.isArray(auth.apikey)) {
    const keyName = auth.apikey.find((b: any) => b.key === 'key')?.value;
    const keyVal = auth.apikey.find((b: any) => b.key === 'value')?.value;
    const inLoc = auth.apikey.find((b: any) => b.key === 'in')?.value || 'header';
    if (inLoc === 'header' && keyName) {
      return {
        id: `auth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        key: String(keyName),
        value: String(keyVal || ''),
        enabled: true
      };
    }
  }
  return null;
}

export function parsePostmanCollectionToStudio(json: any): ParsedPostmanImport {
  if (!json || typeof json !== 'object' || !Array.isArray(json.item)) {
    throw new Error('El archivo no parece ser una colección válida de Postman (falta el arreglo "item").');
  }

  const collectionName = json.info?.name || 'Colección Importada';
  const description = json.info?.description || '';
  const requests: Array<Omit<StudioRequest, 'id' | 'collectionId'>> = [];

  const walkItems = (items: any[], folderPrefix: string = '') => {
    for (const item of items) {
      if (!item) continue;
      if (Array.isArray(item.item)) {
        const nextPrefix = folderPrefix ? `${folderPrefix} / ${item.name || 'Carpeta'}` : (item.name || '');
        walkItems(item.item, nextPrefix);
        continue;
      }

      if (!item.request) continue;
      const req = item.request;
      const method = normalizeMethod(req.method);
      const url = extractPostmanUrl(req.url);
      const headers: StudioHeaderItem[] = [];

      if (Array.isArray(req.header)) {
        req.header.forEach((h: any, idx: number) => {
          if (h?.key) {
            headers.push({
              id: `pm-h-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
              key: String(h.key),
              value: String(h.value ?? ''),
              enabled: !h.disabled
            });
          }
        });
      }

      const authHeader = extractPostmanAuthHeader(req.auth || json.auth);
      if (authHeader && !headers.some(h => h.key.toLowerCase() === authHeader.key.toLowerCase())) {
        headers.push(authHeader);
      }

      let apiType: ApiType = 'REST';
      let query = '';
      let variablesJson = '{}';
      let body = '';

      if (req.body?.mode === 'graphql' && req.body.graphql) {
        apiType = 'GRAPHQL';
        query = String(req.body.graphql.query || '');
        variablesJson = typeof req.body.graphql.variables === 'string'
          ? req.body.graphql.variables || '{}'
          : JSON.stringify(req.body.graphql.variables || {}, null, 2);
      } else if (req.body?.mode === 'raw' && typeof req.body.raw === 'string') {
        const raw = req.body.raw.trim();
        let parsedRaw: any = null;
        try {
          parsedRaw = JSON.parse(raw);
        } catch {}

        if (parsedRaw && typeof parsedRaw === 'object' && typeof parsedRaw.query === 'string') {
          apiType = 'GRAPHQL';
          query = parsedRaw.query;
          variablesJson = JSON.stringify(parsedRaw.variables || {}, null, 2);
        } else {
          apiType = 'REST';
          body = raw;
        }
      } else if (req.body?.mode === 'urlencoded' && Array.isArray(req.body.urlencoded)) {
        apiType = 'REST';
        const pairs = req.body.urlencoded
          .filter((p: any) => !p.disabled && p.key)
          .map((p: any) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value ?? '')}`);
        body = pairs.join('&');
      }

      const displayName = folderPrefix ? `[${folderPrefix}] ${item.name || 'Petición'}` : (item.name || 'Petición');

      requests.push({
        name: displayName,
        apiType,
        method: apiType === 'GRAPHQL' ? 'POST' : method,
        url,
        query,
        variablesJson,
        body,
        headers,
        disabledEnvHeaders: []
      });
    }
  };

  walkItems(json.item);

  return {
    collectionName,
    description,
    requests
  };
}

// ============================================================================
// 2. POSTMAN COLLECTION EXPORT (v2.1.0)
// ============================================================================

export function exportStudioCollectionToPostman(
  collection: StudioCollection,
  requests: StudioRequest[]
): void {
  const items = requests.map(req => {
    const header = (req.headers || []).map(h => ({
      key: h.key,
      value: h.value,
      type: 'text',
      disabled: !h.enabled
    }));

    const rawUrl = req.url || (req.apiType === 'GRAPHQL' ? '{{magentoUrl}}' : '{{magentoRestUrl}}');

    const body =
      req.apiType === 'GRAPHQL'
        ? {
            mode: 'graphql',
            graphql: {
              query: req.query || '',
              variables: req.variablesJson || '{}'
            }
          }
        : req.method !== 'GET' && req.method !== 'DELETE' && req.body
        ? {
            mode: 'raw',
            raw: req.body,
            options: { raw: { language: 'json' } }
          }
        : undefined;

    return {
      name: req.name,
      request: {
        method: req.apiType === 'GRAPHQL' ? 'POST' : req.method,
        header,
        ...(body ? { body } : {}),
        url: {
          raw: rawUrl
        }
      },
      response: []
    };
  });

  const postmanDoc = {
    info: {
      _postman_id: collection.id,
      name: collection.name,
      description: collection.description || `Colección exportada desde API & GraphQL Studio`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    },
    item: items
  };

  triggerJsonDownload(postmanDoc, `${sanitizeFilename(collection.name)}.postman_collection.json`);
}

// ============================================================================
// 3. POSTMAN ENVIRONMENT IMPORT / EXPORT
// ============================================================================

export function parsePostmanEnvironment(json: any): Partial<Environment> {
  if (!json || typeof json !== 'object' || !Array.isArray(json.values)) {
    throw new Error('El archivo no es un entorno válido de Postman (falta el arreglo "values").');
  }

  const variables: Record<string, string> = {};
  let magentoUrl = '';
  let magentoRestUrl = '';
  let storeCode = '';

  for (const item of json.values) {
    if (!item || item.enabled === false || !item.key) continue;
    const key = String(item.key).trim();
    const val = String(item.value ?? '');
    const lower = key.toLowerCase();

    if (lower === 'magentourl' || lower === 'graphql_url' || lower === 'base_url') {
      if (!magentoUrl) magentoUrl = val;
    } else if (lower === 'magentoresturl' || lower === 'rest_url') {
      if (!magentoRestUrl) magentoRestUrl = val;
    } else if (lower === 'storecode' || lower === 'store_code' || lower === 'store') {
      if (!storeCode) storeCode = val;
    }
    variables[key] = val;
  }

  return {
    name: json.name || 'Entorno Postman Importado',
    magentoUrl: magentoUrl || 'https://example.com/graphql',
    magentoRestUrl: magentoRestUrl || '',
    storeCode: storeCode || '',
    variables,
    customHeaders: {}
  };
}

export function exportEnvironmentToPostman(env: Environment): void {
  const values: Array<{ key: string; value: string; type: string; enabled: boolean }> = [];

  if (env.magentoUrl) {
    values.push({ key: 'magentoUrl', value: env.magentoUrl, type: 'default', enabled: true });
  }
  if (env.magentoRestUrl) {
    values.push({ key: 'magentoRestUrl', value: env.magentoRestUrl, type: 'default', enabled: true });
  }
  if (env.storeCode) {
    values.push({ key: 'storeCode', value: env.storeCode, type: 'default', enabled: true });
  }

  Object.entries(env.variables || {}).forEach(([k, v]) => {
    if (!['magentourl', 'magentoresturl', 'storecode'].includes(k.toLowerCase())) {
      values.push({ key: k, value: String(v ?? ''), type: 'default', enabled: true });
    }
  });

  const doc = {
    id: env.id,
    name: env.name,
    values,
    _postman_variable_scope: 'environment',
    _postman_exported_at: new Date().toISOString(),
    _postman_exported_using: 'Magento Flow Runner Studio'
  };

  triggerJsonDownload(doc, `${sanitizeFilename(env.name)}.postman_environment.json`);
}

// ============================================================================
// 4. cURL COMMAND PARSER
// ============================================================================

export interface ParsedCurlCommand {
  apiType: ApiType;
  method: HttpMethod;
  url: string;
  headers: StudioHeaderItem[];
  query: string;
  variablesJson: string;
  body: string;
}

function tokenizeShellArgs(input: string): string[] {
  const cleaned = input.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cleaned.length) {
        current += cleaned[++i];
      } else if (ch === quote) {
        // Handle POSIX '\'' escape inside single quotes
        if (quote === "'" && cleaned.slice(i, i + 4) === "'\\''") {
          current += "'";
          i += 3;
        } else {
          quote = null;
        }
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

export function parseCurlCommand(curlText: string): ParsedCurlCommand {
  const tokens = tokenizeShellArgs(curlText);
  if (tokens.length === 0 || tokens[0].toLowerCase() !== 'curl') {
    throw new Error('El texto debe comenzar con "curl".');
  }

  let method: HttpMethod | null = null;
  let url = '';
  const headers: StudioHeaderItem[] = [];
  let dataParts: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if ((tok === '-X' || tok === '--request') && i + 1 < tokens.length) {
      method = normalizeMethod(tokens[++i]);
    } else if ((tok === '-H' || tok === '--header') && i + 1 < tokens.length) {
      const rawH = tokens[++i];
      const colonIdx = rawH.indexOf(':');
      if (colonIdx > 0) {
        headers.push({
          id: `curl-h-${Date.now()}-${headers.length}`,
          key: rawH.slice(0, colonIdx).trim(),
          value: rawH.slice(colonIdx + 1).trim(),
          enabled: true
        });
      }
    } else if (
      (tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary' || tok === '--data-urlencode') &&
      i + 1 < tokens.length
    ) {
      dataParts.push(tokens[++i]);
    } else if (tok === '--url' && i + 1 < tokens.length) {
      url = tokens[++i];
    } else if (!tok.startsWith('-') && !url && /^https?:\/\//i.test(tok)) {
      url = tok;
    } else if (!tok.startsWith('-') && !url && tok.includes('{{')) {
      url = tok;
    }
  }

  const rawBody = dataParts.join('&');
  const resolvedMethod: HttpMethod = method || (rawBody ? 'POST' : 'GET');

  let apiType: ApiType = 'REST';
  let query = '';
  let variablesJson = '{}';
  let body = rawBody;

  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === 'object' && typeof parsed.query === 'string') {
        apiType = 'GRAPHQL';
        query = parsed.query;
        variablesJson = JSON.stringify(parsed.variables || {}, null, 2);
        body = '';
      } else {
        body = JSON.stringify(parsed, null, 2);
      }
    } catch {
      // Keep raw string body
    }
  }

  return {
    apiType,
    method: apiType === 'GRAPHQL' ? 'POST' : resolvedMethod,
    url,
    headers,
    query,
    variablesJson,
    body
  };
}
