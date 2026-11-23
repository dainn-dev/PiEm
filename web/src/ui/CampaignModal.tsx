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
        className="lib-modal"
        style={{ width: 'min(460px, 100%)', padding: 24, overflow: 'hidden' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Banner ảnh hoặc gradient */}
        {campaign.imageUrl ? (
          <div style={{ margin: '-24px -24px 20px -24px', maxHeight: 180, overflow: 'hidden' }}>
            <img
              src={campaign.imageUrl}
              alt={campaign.title}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          </div>
        ) : (
          <div
            style={{
              margin: '-24px -24px 20px -24px',
              padding: '24px 20px',
              background:
                'linear-gradient(135deg, rgba(245, 158, 11, 0.2), color-mix(in srgb, var(--accent) 15%, transparent), rgba(168, 85, 247, 0.2))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            }}
          >
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: 16,
                background: 'linear-gradient(135deg, #f59e0b, #ec4899)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 8px 24px rgba(245, 158, 11, 0.35)',
                color: '#fff',
              }}
            >
              {campaign.actionType === 'upgrade' ? <IconCrown size={30} /> : <span style={{ fontSize: 28 }}>📢</span>}
            </div>
          </div>
        )}

        {/* Badge */}
        {campaign.badge && (
          <div style={{ marginBottom: 10 }}>
            <span
              style={{
                display: 'inline-block',
                padding: '3px 10px',
                fontSize: 11,
                fontWeight: 700,
                borderRadius: 12,
                background: 'rgba(245, 158, 11, 0.2)',
                color: '#fbbf24',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
              }}
            >
              {campaign.badge}
            </span>
          </div>
        )}

        {/* Tiêu đề & nội dung */}
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 10px 0', color: '#f3f4f6', lineHeight: 1.35 }}>
          {campaign.title}
        </h2>

        <div style={{ fontSize: 14, color: '#9ca3af', lineHeight: 1.6, whiteSpace: 'pre-line', marginBottom: 16 }}>
          {campaign.content}
        </div>

        {/* Hộp mã khuyến mãi nếu có */}
        {campaign.promoCode && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px dashed rgba(245, 158, 11, 0.5)',
              marginBottom: 16,
            }}
          >
            <div>
              <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 2 }}>{t('Mã khuyến mãi')}</div>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  color: '#fbbf24',
                  fontFamily: 'monospace',
                }}
              >
                {campaign.promoCode}
              </div>
            </div>
            <button
              type="button"
              className="lib-btn"
              style={{ fontSize: 12, padding: '5px 12px', display: 'flex', alignItems: 'center', gap: 4 }}
              onClick={copyPromoCode}
            >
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

        {/* Checkbox không hiện lại hôm nay */}
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            color: '#9ca3af',
            cursor: 'pointer',
            userSelect: 'none',
            marginTop: 8,
          }}
        >
          <input
            type="checkbox"
            checked={dismissToday}
            onChange={(e) => setDismissToday(e.target.checked)}
            style={{ accentColor: 'var(--accent)' }}
          />
          <span>{t('Không hiện lại hôm nay')}</span>
        </label>

        {/* Nút hành động */}
        <div className="lib-modal-actions" style={{ marginTop: 20 }}>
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
