const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const providers = {
  bailian: { env: 'DASHSCOPE_API_KEY', name: '阿里云百炼', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/models' },
  ark: { env: 'ARK_API_KEY', name: '火山方舟', url: 'https://ark.cn-beijing.volces.com/api/v3/models' },
};
const cookieName = 'chengjing_credentials';
function tokenFor(req) {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)chengjing_credentials=([a-f0-9]{64})(?:;|$)/);
  return match?.[1] || null;
}
function validKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!/^[\x21-\x7e]{8,512}$/.test(key)) throw Error('请粘贴完整的 API Key，不能包含空格或换行。');
  return key;
}
async function checkConnection(provider, key, { fetcher = fetch, url = providers[provider]?.url } = {}) {
  if (!providers[provider]) throw Error('不支持的服务。');
  key = validKey(key);
  let response, data;
  try {
    response = await fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (response.ok) data = await response.json();
    else await response.body?.cancel();
  } catch { throw Error('连接超时或服务暂时不可达，请稍后重新检测。'); }
  if (response.status === 401 || response.status === 403) throw Error('密钥未通过验证，请检查是否复制完整，以及是否为北京地域的 API Key。');
  if (response.status === 429) throw Error('服务暂时限流，请稍后重新检测。');
  if (!response.ok || !Array.isArray(data?.data) || data.error) throw Error('服务未返回有效的连接结果，请稍后重新检测。');
  return { checkedAt: new Date().toISOString() };
}
function createVault(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const masterFile = path.join(directory, 'vault.key');
  try { fs.writeFileSync(masterFile, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const master = fs.readFileSync(masterFile);
  const fileFor = token => path.join(directory, crypto.createHash('sha256').update(token).digest('hex') + '.enc');
  const pending = new Set();
  function read(token) {
    if (!token) return {};
    try {
      const bytes = fs.readFileSync(fileFor(token)), decipher = crypto.createDecipheriv('aes-256-gcm', master, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(token)); decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
    } catch (e) { if (e.code === 'ENOENT') return {}; return {}; } // Fail closed, never substitute service keys.
  }
  function write(token, value) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', master, iv);
    cipher.setAAD(Buffer.from(token));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    const file = fileFor(token), temp = file + '.tmp';
    fs.writeFileSync(temp, Buffer.concat([iv, cipher.getAuthTag(), encrypted]), { mode: 0o600 }); fs.renameSync(temp, file);
  }
  function ensure(req, res) {
    let token = tokenFor(req);
    if (!token) {
      token = crypto.randomBytes(32).toString('hex');
      res.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${req.socket.encrypted ? '; Secure' : ''}`);
    }
    return token;
  }
  function status(token) {
    const data = read(token);
    return Object.fromEntries(Object.keys(providers).map(id => [id, { configured: !!data[id]?.key, checkedAt: data[id]?.checkedAt || null, maskedKey: data[id]?.key ? '••••••••••••' + data[id].key.slice(-4) : '' }]));
  }
  function reveal(token, provider) {
    if (!Object.hasOwn(providers, provider)) throw Error('不支持的服务。');
    const key = read(token)[provider]?.key;
    if (!key) throw Error('尚未保存密钥，请先连接。');
    return { key };
  }
  function envFor(req) {
    const data = read(tokenFor(req));
    // Send user credentials only to the same official services used by the check.
    return { ...process.env, DASHSCOPE_API_KEY: data.bailian?.key || '', ARK_API_KEY: data.ark?.key || '', PLANNER_DASHSCOPE_BASE_URL: 'https://dashscope.aliyuncs.com', DASHSCOPE_WORKSPACE_ID: '', ARK_IMAGE_ENDPOINT: 'https://ark.cn-beijing.volces.com/api/v3/images/generations' };
  }
  async function checkAndSave(token, provider, key, options) {
    if (!providers[provider]) throw Error('不支持的服务。');
    if (pending.has(token)) throw Error('正在检测连接，请稍候。');
    const saved = read(token), candidate = validKey(key || saved[provider]?.key);
    pending.add(token);
    try {
      const result = await checkConnection(provider, candidate, options);
      write(token, { ...saved, [provider]: { key: candidate, ...result } });
      return status(token);
    } finally { pending.delete(token); }
  }
  function remove(token, provider) {
    if (!providers[provider]) throw Error('不支持的服务。');
    if (pending.has(token)) throw Error('正在检测连接，请稍候。');
    const saved = read(token); delete saved[provider]; write(token, saved); return status(token);
  }
  return { ensure, status, envFor, checkAndSave, remove, reveal };
}
module.exports = { createVault, checkConnection, validKey, providers };
