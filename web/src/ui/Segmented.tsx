export interface SegOption<T> {
  value: T;
  label: string;
  title: string;
}

interface SegmentedProps<T> {
  label: string;
  /** Phím tắt hiện trong tooltip; bỏ trống nếu không có. */
  hint?: string;
  options: readonly SegOption<T>[];
  value: T;
  onSelect: (value: T) => void;
  className?: string;
}

/** Nhóm nút chọn một (radio) kiểu "segmented control", dùng chung cho các bảng điều khiển. */
export function Segmented<T extends string>({ label, hint, options, value, onSelect, className }: SegmentedProps<T>) {
  return (
    <div className={`seg-row${className ? ` ${className}` : ''}`}>
      <span className="label">{label}</span>
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={`seg-btn${o.value === value ? ' active' : ''}`}
            title={hint ? `${o.title} (${hint})` : o.title}
            onClick={(e) => {
              e.currentTarget.blur(); // để Space/phím đàn không kích hoạt lại nút
              onSelect(o.value);
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Giá trị kế tiếp trong danh sách (vòng lại đầu). */
export const nextOption = <T,>(list: readonly { value: T }[], cur: T): T =>
  list[(list.findIndex((o) => o.value === cur) + 1) % list.length].value;
