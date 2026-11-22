'use strict';

module.exports = {
  register() {},
  /** Tạo Super Admin đầu tiên từ env nếu DB trống, tránh trang đăng ký admin bị lộ khi đưa CMS ra Internet. */
  async bootstrap({ strapi }) {
    const email = process.env.CMS_ADMIN_EMAIL;
    const password = process.env.CMS_ADMIN_PASSWORD;
    if (!email || !password || (await strapi.db.query('admin::user').count()) > 0) return;
    const role = await strapi.service('admin::role').getSuperAdmin();
    await strapi.service('admin::user').create({
      email,
      password,
      firstname: process.env.CMS_ADMIN_NAME || 'Admin',
      lastname: 'PiEm',
      isActive: true,
      registrationToken: null,
      roles: role ? [role.id] : [],
    });
    strapi.log.info(`Đã tạo tài khoản quản trị đầu tiên: ${email}`);
  },
};
