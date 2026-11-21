import { useEffect, useState } from 'react';
import type { CameraMode, CameraRigApi, ViewPreset } from '../scene/cameraTypes';
import { isTypingTarget } from './format';
import { nextOption as next, Segmented } from './Segmented';
import { t } from '../i18n';

const MODES = (): { value: CameraMode; label: string; title: string }[] => [
  { value: 'follow', label: t('Theo nhạc'), title: t('Tự căn theo dải note sắp chơi') },
  { value: 'song', label: t('Cả bài'), title: t('Cố định theo dải note của cả bài') },
  { value: 'free', label: t('Tự do'), title: t('Tự xoay/kéo camera (kéo nền cũng chuyển sang chế độ này)') },
];

const PRESETS = (): { value: ViewPreset; label: string; title: string }[] => [
  { value: 'player', label: t('Người chơi'), title: t('Nhìn từ ghế người chơi') },
  { value: 'top', label: t('Từ trên'), title: t('Nhìn thẳng từ trên xuống') },
  { value: 'side', label: t('Nghiêng'), title: t('Nhìn nghiêng từ một bên') },
];

const HANDS_OPTIONS = (): { value: 'on' | 'off'; label: string; title: string }[] => [
  { value: 'on', label: t('Hiện'), title: t('Hiện bàn tay ảo bấm theo bài') },
  { value: 'off', label: t('Ẩn'), title: t('Ẩn bàn tay ảo') },
];

interface CameraControlsProps {
  rig: CameraRigApi;
  /** Bật/tắt bàn tay ảo (phím B). */
  hands?: { visible: boolean; onToggle: (visible: boolean) => void };
}

/**
 * Phím tắt C (chế độ camera) / V (góc nhìn) / B (bàn tay) — không trùng phím đàn A W S E D F T G Y H U J K O L P ; Z X
 * và phím điều khiển phát. Gắn ở App để vẫn chạy khi bảng cài đặt đóng.
 */
export function useCameraShortcuts(rig: CameraRigApi | null, hands?: CameraControlsProps['hands']) {
  useEffect(() => {
    if (!rig) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
      if (e.code === 'KeyC') rig.setMode(next(MODES(), rig.mode));
      else if (e.code === 'KeyV') rig.setPreset(next(PRESETS(), rig.preset));
      else if (e.code === 'KeyB' && hands) hands.onToggle(!hands.visible);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rig, hands]);
}

/** Chọn chế độ camera, góc nhìn đặt sẵn và hiện/ẩn bàn tay (phím tắt ở useCameraShortcuts). */
export function CameraControls({ rig, hands }: CameraControlsProps) {
  const [mode, setMode] = useState(rig.mode);
  const [preset, setPreset] = useState(rig.preset);

  // Rig tự chuyển sang "Tự do" khi người dùng kéo xoay camera → đồng bộ lại qua onChange.
  useEffect(() => {
    setMode(rig.mode);
    setPreset(rig.preset);
    return rig.onChange(() => {
      setMode(rig.mode);
      setPreset(rig.preset);
    });
  }, [rig]);

  return (
    <div className="camera-panel">
      <Segmented
        label="Camera"
        hint="C"
        options={MODES()}
        value={mode}
        onSelect={(m) => rig.setMode(m)}
      />
      <Segmented
        label={t('Góc nhìn')}
        hint="V"
        options={PRESETS()}
        value={preset}
        onSelect={(p) => rig.setPreset(p)}
      />
      {hands && (
        <Segmented
          label={t('Bàn tay')}
          hint="B"
          options={HANDS_OPTIONS()}
          value={hands.visible ? 'on' : 'off'}
          onSelect={(v) => hands.onToggle(v === 'on')}
        />
      )}
    </div>
  );
}
