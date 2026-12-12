// Errors carry a stable `code` (plus interpolated `params`) alongside the
// Chinese text so the bilingual frontend can render localized messages; the
// text stays authoritative whenever a client does not know the code.
export function httpError(status, code, message, params) {
  return Object.assign(new Error(message), { status, code, params: params || {} });
}

export async function body(req, limit = 16 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw httpError(413, 'request.tooLarge', '请求内容超过大小限制');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw httpError(400, 'request.badJson', '请求格式不是有效 JSON'); }
}
