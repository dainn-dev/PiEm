import { useState } from 'react';
import type { Campaign } from '../account/api';
import { t } from '../i18n';
import { IconCheck, IconCrown } from './library/icons';

export interface CampaignModalProps {
  campaign: Campaign;
  onClose: () => void;
  onUpgrade: (promoCode?: string | null) => void;
}

export function CampaignModal({ campaign, onClose, onUpgrade }: CampaignModalProps) {
  const [dismissToday, setDismissToday] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleDismissCheck = () => {
    if (dismissToday) {
      try {
        const tomorrow = Date.now() + 24 * 3600 * 1000;
        localStorage.setItem(`piem.campaign_dismissed_until_${campaign.id}`, String(tomorrow));
      } catch {
        // bỏ qua lỗi nếu localStorage bị chặn
      }
    }
  };

  const handleAction = () => {
    handleDismissCheck();
    if (campaign.actionType === 'upgrade') {
      onUpgrade(campaign.promoCode);
      onClose();
    } else if (campaign.actionType === 'link') {
      if (campaign.actionUrl) {
        window.open(campaign.actionUrl, '_blank', 'noopener,noreferrer');
      }
      onClose();
    } else {
      onClose();
    }
  };

  const handleClose = () => {
    handleDismissCheck();
    onClose();
  };

  const copyPromoCode = async () => {
    if (!campaign.promoCode) return;
    try {
      await navigator.clipboard.writeText(campaign.promoCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // bỏ qua lỗi clipboard
    }
  };

  return (
    <div className="lib-modal-back" onPointerDown={handleClose}>
      <div
        className="lib-modal lib-campaign"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Banner: ảnh của chiến dịch, hoặc khối Pro mặc định */}
        {campaign.imageUrl ? (
          <div className="lib-campaign-banner image">
            <img src={campaign.imageUrl} alt={campaign.title} />
          </div>
        ) : (
          <div className="lib-campaign-banner">
            <span className="lib-campaign-icon">{campaign.actionType === 'upgrade' ? <IconCrown size={28} /> : <span aria-hidden>📢</span>}</span>
          </div>
        )}

        {campaign.badge && <span className="lib-campaign-badge">{campaign.badge}</span>}

        <h2 className="lib-campaign-title">{campaign.title}</h2>
        <div className="lib-campaign-body">{campaign.content}</div>

        {campaign.promoCode && (
          <div className="lib-campaign-code">
            <div>
              <small>{t('Mã khuyến mãi')}</small>
              <b>{campaign.promoCode}</b>
            </div>
            <button type="button" className="lib-btn small" onClick={copyPromoCode}>
              {copied ? (
                <>
                  <IconCheck size={14} />
                  <span>{t('Đã chép')}</span>
                </>
              ) : (
                <span>{t('Sao chép')}</span>
              )}
            </button>
          </div>
        )}

        <label className="lib-campaign-dismiss">
          <input type="checkbox" checked={dismissToday} onChange={(e) => setDismissToday(e.target.checked)} />
          <span>{t('Không hiện lại hôm nay')}</span>
        </label>

        <div className="lib-modal-actions">
          <button type="button" className="lib-btn" onClick={handleClose}>
            {t('Để sau')}
          </button>
          <button type="button" className="lib-btn pro" onClick={handleAction}>
            {campaign.actionLabel ||
              (campaign.actionType === 'upgrade'
                ? t('Nâng cấp ngay')
                : campaign.actionType === 'link'
                  ? t('Xem chi tiết')
                  : t('Đã hiểu'))}
          </button>
        </div>
      </div>
    </div>
  );
}
