'use strict';

/**
 * 后台统一请求封装：只处理 baseURL、token、错误码与幂等 ID。
 * 数值校验全部由后端负责；这里仅做交互层的最小检查（概率合计）以便即时提示。
 */

import { withRequestId } from './logic.js';

const DEFAULT_BASE_URL = 'http://localhost:3001/api/v1';
const TOKEN_KEY = 'yilingjue_admin_token';

export function getBaseUrl() {
  return import.meta.env.VITE_API_BASE_URL || DEFAULT_BASE_URL;
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

const nextRequestId = () => (globalThis.crypto && crypto.randomUUID
  ? crypto.randomUUID()
  : `admin-${Date.now()}-${Math.floor(Math.random() * 1e6)}`);

/**
 * @param {string} path 相对 /api/v1 的路径
 * @param {{method?:string, body?:Object, write?:boolean, idempotent?:boolean}} options 请求配置
 * @returns {Promise<any>} data 字段
 */
export async function api(path, options = {}) {
  const { method = 'GET', body, write = false, idempotent = true } = options;
  const rawPayload = { ...(body || {}) };
  const payload = write && idempotent ? withRequestId(rawPayload, nextRequestId()) : rawPayload;

  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${getBaseUrl()}${path}`, {
    method,
    headers,
    body: ['GET', 'HEAD'].includes(method) ? undefined : JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({ code: -1, message: '响应不是合法 JSON' }));
  if (!res.ok || json.code !== 0) {
    const error = new Error(json.message || `请求失败（HTTP ${res.status}）`);
    error.code = json.code;
    error.requestId = json.requestId;
    throw error;
  }
  return json.data;
}

export const adminApi = {
  login: (username, password) => api('/auth/admin/login', {
    method: 'POST', body: { username, password }, write: false, idempotent: false,
  }),
  configBalance: () => api('/admin/config/balance'),
  updateBalance: (values, reason) => api('/admin/config/balance', {
    method: 'PUT', body: { values, reason }, write: true,
  }),
  configOdds: () => api('/admin/config/shop-odds'),
  updateOdds: (rows, reason) => api('/admin/config/shop-odds', {
    method: 'PUT', body: { rows, reason }, write: true,
  }),
  refresh: () => api('/admin/config/refresh', { method: 'POST', write: true }),
};
