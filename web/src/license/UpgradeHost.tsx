// Bảng nâng cấp + hộp đăng nhập dùng chung (ngoài Thư viện): mở qua requestUpgrade() / gate() / requestSignIn() /
// upgradeFromError() trong license/upgrade.ts.
import { useEffect, useState } from 'react';
import { AccountModal } from '../ui/AccountModal';
import { getLicenseState, isLicenseSettled, onLicenseChange } from './entitlements';
import { closeUpgrade, launchPromptDone, onSignInRequest, resolveLaunchPrompt, useUpgradeRequest } from './upgrade';
import { UpgradeSheet } from './UpgradeSheet';

export function UpgradeHost() {
  const req = useUpgradeRequest();
  const [signIn, setSignIn] = useState(false);
  useEffect(() => onSignInRequest(() => setSignIn(true)), []);

  // Vừa vào app mà đang dùng gói Free (bản có khoá) → hiện bảng nâng cấp ngay, một lần mỗi lần mở app. Chờ máy chủ báo
  // gói thật (tránh hiện nhầm cho người đã Pro ở máy mới); quá 4 giây vẫn chưa biết thì dùng bản lưu ở máy.
  useEffect(() => {
    if (launchPromptDone()) return;
    let timer = 0;
    const decide = () => {
      const s = getLicenseState();
      resolveLaunchPrompt(s.enforced && s.plan === 'free');
    };
    const tryNow = () => {
      if (!isLicenseSettled()) return false;
      window.clearTimeout(timer);
      off();
      decide();
      return true;
    };
    const off = onLicenseChange(() => void tryNow());
    timer = window.setTimeout(() => {
      off();
      decide();
    }, 4000);
    void tryNow();
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <>
      {req && (
        <UpgradeSheet
          reason={req.reason}
          initialPromoCode={req.initialPromoCode}
          onUnlocked={req.then}
          onSignIn={() => {
            closeUpgrade();
            setSignIn(true);
          }}
          onClose={closeUpgrade}
        />
      )}
      {signIn && <AccountModal onClose={() => setSignIn(false)} />}
    </>
  );
}
