'use strict';

const { ok } = require('../utils/response');
const { asyncHandler } = require('./asyncHandler');

/** 后台管理：数值配置（H 组第一批） */
function createAdminController(services) {
  const admin = services.adminService;
  return {
    configBalance: asyncHandler(async (req, res) => ok(res, await admin.configBalance())),

    updateBalance: asyncHandler(async (req, res) => {
      const data = await admin.updateBalance(req.body.values, req.user, req.body.reason);
      ok(res, data);
    }),

    configOdds: asyncHandler(async (req, res) => ok(res, await admin.configOdds())),

    updateOdds: asyncHandler(async (req, res) => {
      const data = await admin.updateOdds(req.body.rows, req.user, req.body.reason);
      ok(res, data);
    }),

    refreshConfig: asyncHandler(async (req, res) => ok(res, await admin.refresh())),
  };
}

module.exports = { createAdminController };
