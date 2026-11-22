// Phần giao diện của plugin "PiEm · Quản trị": một mục trên menu trái (chỉ hiện với vai trò có quyền xem).
import { Shield } from '@strapi/icons';

const PLUGIN = 'piem-admin';

export default {
  register(app) {
    app.addMenuLink({
      to: `plugins/${PLUGIN}`,
      icon: Shield,
      intlLabel: { id: `${PLUGIN}.plugin.name`, defaultMessage: 'PiEm · Quản trị' },
      Component: () => import('./pages/App.jsx'),
      permissions: [{ action: `plugin::${PLUGIN}.read`, subject: null }],
    });
    app.registerPlugin({ id: PLUGIN, name: 'PiEm · Quản trị' });
  },
  bootstrap() {},
};
