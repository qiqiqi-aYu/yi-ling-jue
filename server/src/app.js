'use strict';

const express = require('express');
const { getServices } = require('./services');
const { createRoutes } = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { requestId } = require('./utils/id');

/**
 * 允许跨域的来源（H5 调试时 Vite  dev server 在 5173，浏览器会先发 OPTIONS 预检）。
 * 小程序模拟器走 uni.request，不受浏览器同源策略限制，但共用这份配置没有副作用。
 * 生产部署可用 CORS_ORIGINS 覆盖（逗号分隔）。
 */
const DEFAULT_CORS_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/**
 * 构建 Express 应用。
 * @param {{services?:Object}} [options] 可注入 services（集成测试用）
 * @returns {Promise<Object>} Express app
 */
async function createApp(options = {}) {
  const services = options.services || (await getServices());
  const app = express();

  app.disable('x-powered-by');

  const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS || DEFAULT_CORS_ORIGINS.join(','))
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Client-Request-Id, X-Request-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    // 预检请求不进入业务路由，直接返回 204
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.locals.requestId = req.headers['x-request-id'] || requestId();
    next();
  });

  app.get('/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime() }));
  app.use('/api/v1', createRoutes(services));

  app.locals.services = services;
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
