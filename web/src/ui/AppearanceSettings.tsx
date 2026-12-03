// Cài đặt → Giao diện: chọn theme (theme màu là Pro) và màu hai tay (miễn phí).
import {
  canUseTheme,
  DEFAULT_HAND,
  HAND_SWATCHES,
  resetHandColors,
  setHandColor,
  setTheme,
  THEMES,
  effectiveTheme,
  useAppearance,
  type ThemeInfo,
} from '../appearance';
import { useLicense } from '../license/entitlements';
import { requestUpgrade } from '../license/upgrade';
import { t } from '../i18n';
import { IconCheck, IconLock } from './library/icons';

export function AppearanceSettings() {
  const look = useAppearance();
  useLicense(); // vẽ lại khi quyền Pro đổi (mở / khoá theme màu)
  const current = effectiveTheme(look);

  const pick = (th: ThemeInfo) => {
    if (canUseTheme(th.id)) {
      setTheme(th.id);
      return;
    }
    // Chưa có Pro: mở bảng nâng cấp; dùng thử / mua xong thì áp theme vừa bấm.
    requestUpgrade(t('Theme màu là tính năng của PiEm Pro.'), () => setTheme(th.id));
  };

  const isDefaultHands = look.hand.L === DEFAULT_HAND.L && look.hand.R === DEFAULT_HAND.R;

  return (
    <div className="look-settings">
      <div className="look-themes" role="radiogroup" aria-label={t('Theme')}>
        {THEMES.map((th) => {
          const locked = !canUseTheme(th.id);
          const on = current === th.id;
          const [bg, surface, accent] = th.swatch;
          return (
            <button
              key={th.id}
              type="button"
              role="radio"
              aria-checked={on}
              className={`look-theme${on ? ' on' : ''}${locked ? ' locked' : ''}`}
              onClick={() => pick(th)}
            >
              <span className="look-preview" style={{ background: bg }} aria-hidden>
                <i style={{ background: surface }} />
                <i style={{ background: surface }} />
                <b style={{ background: accent }} />
              </span>
              <span className="look-name">
                {t(th.name)}
                {locked && <IconLock size={12} />}
                {on && <IconCheck size={14} />}
              </span>
            </button>
          );
        })}
      </div>

      <div className="look-hands">
        {(['L', 'R'] as const).map((hand) => (
          <div key={hand} className="look-hand">
            <span className="look-hand-label">{hand === 'L' ? t('Tay trái') : t('Tay phải')}</span>
            <div className="look-swatches" role="radiogroup" aria-label={hand === 'L' ? t('Tay trái') : t('Tay phải')}>
              {HAND_SWATCHES.map((s) => {
                const other = s.color === look.hand[hand === 'L' ? 'R' : 'L'];
                return (
                  <button
                    key={s.color}
                    type="button"
                    role="radio"
                    aria-checked={look.hand[hand] === s.color}
                    aria-label={t(s.name)}
                    title={other ? t('{c} — đổi màu với tay kia', { c: t(s.name) }) : t(s.name)}
                    className={`look-swatch${look.hand[hand] === s.color ? ' on' : ''}`}
                    style={{ background: s.color }}
                    onClick={() => setHandColor(hand, s.color)}
                  />
                );
              })}
            </div>
          </div>
        ))}
        <p className="look-hint">
          {t('Màu tay dùng cho nốt rơi, phím sáng, bàn tay ảo và bản nhạc. Xanh lá luôn là phím bạn bấm.')}
          {!isDefaultHands && (
            <button type="button" className="look-reset" onClick={resetHandColors}>
              {t('Về màu mặc định')}
            </button>
          )}
        </p>
      </div>
    </div>
  );
}
