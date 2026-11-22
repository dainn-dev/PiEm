// Bảng nâng cấp + hộp đăng nhập dùng chung (ngoài Thư viện): mở qua requestUpgrade() / gate() / requestSignIn() /
// upgradeFromError() trong license/upgrade.ts.
import { useEffect, useState } from 'react';
import { AccountModal } from '../ui/AccountModal';
import { closeUpgrade, onSignInRequest, useUpgradeRequest } from './upgrade';
import { UpgradeSheet } from './UpgradeSheet';

export function UpgradeHost() {
  const req = useUpgradeRequest();
  const [signIn, setSignIn] = useState(false);
  useEffect(() => onSignInRequest(() => setSignIn(true)), []);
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
