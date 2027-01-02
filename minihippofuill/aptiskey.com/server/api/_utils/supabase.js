const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY?.trim();
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY?.trim();

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.warn(
    '[supabase] Missing SUPABASE_URL or SUPABASE_SERVICE_KEY. API routes will fail until these are configured.'
  );
}

async function supabaseFetch(path, options = {}) {
  const url = `${SUPABASE_URL}${path}`;
  const headers = {
    apikey: SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
    'Content-Type': 'application/json',
    ...options.headers
  };

  const response = await fetch(url, {
    ...options,
    headers
  });

  if (!response.ok) {
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text || 'Unknown Supabase error' };
    }
    const message =
      parsed.error ||
      parsed.message ||
      parsed.details ||
      text ||
      'Supabase request failed';
    const error = new Error(message);
    error.status = response.status;
    error.details = parsed;
    throw error;
  }

  if (options.method === 'HEAD') {
    return null;
  }

  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function selectFrom(
  table,
  { filters = [], or, order, limit, offset, single, columns = '*' } = {}
) {
  const params = [];
  filters.forEach(({ column, operator = 'eq', value }) => {
    params.push(`${encodeURIComponent(column)}=${operator}.${encodeURIComponent(value)}`);
  });
  // or: điều kiện "hoặc" kiểu PostgREST, vd '(type.eq.a,and(x.is.null,y.eq.b))'.
  if (or) params.push(`or=${encodeURIComponent(or)}`);
  params.push(`select=${columns}`);
  if (order) {
    // order: { column, asc } hoặc mảng nhiều cột (cột sau phân định khi cột trước trùng).
    const orders = Array.isArray(order) ? order : [order];
    params.push(`order=${orders.map((o) => `${o.column}.${o.asc === false ? 'desc' : 'asc'}`).join(',')}`);
  }
  if (limit) {
    params.push(`limit=${limit}`);
  }
  if (offset) {
    params.push(`offset=${offset}`);
  }
  if (single) {
    params.push('limit=1');
  }

  const query = params.join('&');
  const data = await supabaseFetch(`/rest/v1/${table}?${query}`, {
    method: 'GET'
  });
  if (single) {
    return Array.isArray(data) ? data[0] : data;
  }
  return data;
}

// Supabase trả tối đa 1000 dòng/lần → đọc hết bảng theo từng trang.
// order phải có cột duy nhất (vd id) để các trang không chồng/sót dòng.
const SELECT_ALL_PAGE_SIZE = 1000;
export async function selectAll(table, options = {}) {
  const rows = [];
  for (let offset = 0; ; offset += SELECT_ALL_PAGE_SIZE) {
    const page = await selectFrom(table, { ...options, limit: SELECT_ALL_PAGE_SIZE, offset });
    if (!Array.isArray(page)) break;
    rows.push(...page);
    if (page.length < SELECT_ALL_PAGE_SIZE) break;
  }
  return rows;
}

export async function insertInto(table, payload) {
  return supabaseFetch(`/rest/v1/${table}`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: {
      Prefer: 'return=representation'
    }
  });
}

// UPSERT: nếu row đã tồn tại theo PK/unique → merge (UPDATE), không thì INSERT.
// Dùng khi có DB trigger tự pre-insert (vd Supabase Auth handle_new_user
// tự tạo public.users khi auth.users insert) — chèn trực tiếp sẽ 409.
// ignoreDuplicates: dòng trùng khoá thì bỏ qua (chỉ trả về các dòng thêm mới). columns: như updateTable.
export async function upsertInto(table, payload, options = {}) {
  const params = [
    ...(options.onConflict ? [`on_conflict=${encodeURIComponent(options.onConflict)}`] : []),
    ...(options.columns ? [`select=${options.columns}`] : [])
  ].join('&');
  return supabaseFetch(`/rest/v1/${table}${params ? `?${params}` : ''}`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: {
      Prefer: `return=representation,resolution=${options.ignoreDuplicates ? 'ignore' : 'merge'}-duplicates`
    }
  });
}

// Gọi hàm SQL (create function ...) qua PostgREST.
export async function callFunction(name, args = {}) {
  return supabaseFetch(`/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });
}

// columns: chỉ trả về các cột này sau khi ghi (mặc định cả dòng) — đỡ tải lại metadata nặng.
export async function updateTable(table, filters, payload, { columns } = {}) {
  const params = filters
    .map(({ column, operator = 'eq', value }) => `${encodeURIComponent(column)}=${operator}.${encodeURIComponent(value)}`)
    .concat(columns ? `select=${columns}` : [])
    .join('&');
  return supabaseFetch(`/rest/v1/${table}?${params}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
    headers: {
      Prefer: 'return=representation'
    }
  });
}

export async function deleteFrom(table, filters) {
  const params = filters
    .map(({ column, operator = 'eq', value }) => `${column}=${operator}.${encodeURIComponent(value)}`)
    .join('&');
  return supabaseFetch(`/rest/v1/${table}?${params}`, {
    method: 'DELETE',
    headers: {
      Prefer: 'return=representation'
    }
  });
}

export function buildSupabaseHeaders({ useAnonKey = false, includeAuthHeader = true } = {}) {
  const apiKey = useAnonKey && SUPABASE_ANON_KEY ? SUPABASE_ANON_KEY : SUPABASE_SERVICE_KEY;
  const headers = {
    apikey: apiKey,
    'Content-Type': 'application/json'
  };

  if (includeAuthHeader) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

export async function callSupabaseAuth(path, options = {}, config = {}) {
  const url = `${SUPABASE_URL}/auth/v1/${path}`;
  const headers = {
    ...buildSupabaseHeaders({ useAnonKey: config.useAnonKey !== false, includeAuthHeader: config.includeAuthHeader !== false }),
    ...options.headers
  };

  const response = await fetch(url, {
    ...options,
    headers
  });

  if (!response.ok) {
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text || 'Auth request failed' };
    }
    // Supabase Auth trả message ở nhiều field tuỳ endpoint:
    //   - admin/users: { msg, code, error_code } cho 422 (vd "A user with this email...")
    //   - oauth/token: { error, error_description }
    //   - signup/login: { error }
    // Lấy field đầu tiên có giá trị thay vì chỉ đọc `error` (nếu không sẽ
    // rơi vào fallback "Auth request failed" che mất lỗi thật).
    const detailMessage = parsed?.msg
      || parsed?.error_description
      || parsed?.error
      || parsed?.message
      || 'Auth request failed';
    const error = new Error(detailMessage);
    error.status = response.status;
    error.details = parsed;
    throw error;
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

export function buildGithubHeaders() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error('Missing GITHUB_TOKEN environment variable');
  }
  return {
    Authorization: `token ${token}`,
    Accept: 'application/vnd.github.v3+json',
    // GitHub API bắt buộc User-Agent (Node tự gửi, Cloudflare Workers thì không → 403).
    'User-Agent': 'MiniHippo'
  };
}

export async function fetchGithubContent(filePath) {
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  if (!owner || !repo) {
    throw new Error('Missing GITHUB_OWNER or GITHUB_REPO environment variables');
  }

  const response = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`,
    {
      headers: buildGithubHeaders()
    }
  );

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub content fetch failed (${response.status})`);
    error.details = text;
    throw error;
  }

  return response.json();
}

export async function putGithubContent(
  filePath,
  { content, message, encoding = 'utf8' }
) {
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  const headers = {
    ...buildGithubHeaders(),
    'Content-Type': 'application/json'
  };

  let sha = null;
  try {
    const current = await fetchGithubContent(filePath);
    sha = current.sha;
  } catch (error) {
    // file may not exist -> ignore 404
  }

  let encodedContent;
  if (encoding === 'base64') {
    encodedContent = content;
  } else {
    encodedContent = Buffer.from(content, encoding).toString('base64');
  }

  const body = {
    message: message || `Update ${filePath}`,
    content: encodedContent,
    branch: process.env.GITHUB_BRANCH || 'main'
  };

  if (sha) {
    body.sha = sha;
  }

  const response = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify(body)
    }
  );

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub upload failed (${response.status})`);
    error.details = text;
    throw error;
  }

  return response.json();
}
