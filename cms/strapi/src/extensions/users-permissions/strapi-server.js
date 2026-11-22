'use strict';
// Ẩn collection "User" của plugin Users & Permissions khỏi Content Manager / Content-Type Builder: PiEm không dùng
// tài khoản người dùng của Strapi (luôn trống), tài khoản PiEm thật nằm ở collection "Customer" (đồng bộ từ
// piem-server). Plugin vẫn chạy bình thường (API token, vai trò Public…).
module.exports = (plugin) => {
  const user = plugin.contentTypes?.user;
  if (user?.schema) {
    user.schema.pluginOptions = {
      ...(user.schema.pluginOptions ?? {}),
      'content-manager': { visible: false },
      'content-type-builder': { visible: false },
    };
  }
  return plugin;
};
