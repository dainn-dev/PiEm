'use strict';

/** Strapi 5 có đường content-manager trả 500 cho ForbiddenError; đổi đúng thành 403, dữ liệu không bị ghi. */
module.exports = () => async (ctx, next) => {
  try {
    await next();
  } catch (err) {
    if (err?.name === 'ForbiddenError' || err?.name === 'PolicyError') {
      ctx.status = 403;
      ctx.body = { data: null, error: { status: 403, name: 'ForbiddenError', message: err.message || 'Forbidden', details: {} } };
      return;
    }
    throw err;
  }
};
