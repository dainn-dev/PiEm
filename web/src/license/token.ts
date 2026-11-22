// Xác thực token bản quyền Ed25519 và lưu trữ chứng chỉ offline (L2).
//
// Token dạng compact: `<payloadB64>.<sigB64>`.
// Trình duyệt dùng WebCrypto API (`Ed25519`) để kiểm tra chữ ký với khoá công khai từ máy chủ.

import { getLicensePublicKey } from '../account/api';

export interface LicenseClaims {
  userId: string;
  plan: 'free' | 'trial' | 'pro';
  features: string[];
  expires: number | null;
  deviceId?: string | null;
  iat: number;
  exp: number;
}

const TOKEN_KEY = 'piem.license.token';
const PUBKEY_KEY = 'piem.license.pubkey';
const MAX_IAT_KEY = 'piem.license.maxIat';

/** 30 ngày dùng offline sau lần làm mới cuối. */
const OFFLINE_GRACE_MS = 30 * 86_400_000;

function base64UrlToBytes(str: string): Uint8Array {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
  const bin = atob(pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Đọc khoá công khai đã lưu, hoặc tải từ máy chủ nếu chưa có. */
export async function getOrFetchPublicKey(): Promise<string | null> {
  try {
    const saved = localStorage.getItem(PUBKEY_KEY);
    if (saved) return saved;
  } catch {
    // bỏ qua
  }
  try {
    const res = await getLicensePublicKey();
    if (res.publicKey) {
      localStorage.setItem(PUBKEY_KEY, res.publicKey);
      return res.publicKey;
    }
  } catch {
    // không lấy được khoá
  }
  return null;
}

/** Lưu token bản quyền nhận được từ máy chủ. */
export function saveLicenseToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // bỏ qua
  }
}

/** Đọc token đã lưu trên máy. */
export function getSavedLicenseToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Xoá token đã lưu. */
export function clearSavedLicenseToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // bỏ qua
  }
}

/**
 * Xác thực chữ ký Ed25519 của token bằng WebCrypto API.
 * Trả về `LicenseClaims` nếu hợp lệ, `null` nếu chữ ký giả hoặc hỏng.
 */
export async function verifyLicenseToken(token: string, publicKeyB64?: string): Promise<LicenseClaims | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;

  const pubKey = publicKeyB64 ?? (await getOrFetchPublicKey());
  if (!pubKey) return null;

  try {
    const sigBytes = base64UrlToBytes(sigB64);
    if (sigBytes.length !== 64) return null;

    const dataBytes = new TextEncoder().encode(payloadB64);
    const pubKeyBytes = base64UrlToBytes(pubKey);

    // Xác thực bằng WebCrypto Ed25519
    const cryptoKey = await crypto.subtle.importKey('raw', pubKeyBytes as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes as BufferSource, dataBytes as BufferSource);
    if (!ok) return null;

    const payloadJson = new TextDecoder().decode(base64UrlToBytes(payloadB64));
    const claims = JSON.parse(payloadJson) as LicenseClaims;

    // Kiểm tra định dạng claims tối thiểu
    if (!claims.userId || !claims.plan || !claims.iat || !claims.exp) return null;

    return claims;
  } catch {
    return null;
  }
}

export interface ValidatedLicense {
  plan: 'free' | 'trial' | 'pro';
  features: string[];
  expires: number | null;
  isValid: boolean;
  needsRefresh: boolean;
}

/**
 * Kiểm tra hạn dùng của claims (kèm bảo vệ lùi đồng hồ và ân hạn offline 30 ngày).
 */
export function validateClaims(claims: LicenseClaims, now = Date.now()): ValidatedLicense {
  // Chống lùi đồng hồ: ghi nhớ iat lớn nhất đã gặp
  let maxIat = 0;
  try {
    maxIat = parseInt(localStorage.getItem(MAX_IAT_KEY) ?? '0', 10) || 0;
  } catch {
    // bỏ qua
  }
  if (claims.iat > maxIat) {
    try {
      localStorage.setItem(MAX_IAT_KEY, claims.iat.toString());
    } catch {
      // bỏ qua
    }
  } else if (now < maxIat - 60_000) {
    // Đồng hồ máy bị chỉnh lùi hơn 1 phút so với mốc thời gian từng thấy -> từ chối gói Pro offline
    return { plan: 'free', features: [], expires: null, isValid: false, needsRefresh: true };
  }

  // Quá hạn ân hạn offline (30 ngày kể từ lúc cấp token)
  if (now > claims.iat + OFFLINE_GRACE_MS) {
    return { plan: 'free', features: [], expires: null, isValid: false, needsRefresh: true };
  }

  // Gói cụ thể đã hết hạn theo kế hoạch (ví dụ dùng thử 14 ngày đã kết thúc)
  if (claims.expires !== null && now >= claims.expires) {
    return { plan: 'free', features: [], expires: null, isValid: true, needsRefresh: false };
  }

  const needsRefresh = now > claims.exp;
  return {
    plan: claims.plan,
    features: claims.features ?? [],
    expires: claims.expires,
    isValid: true,
    needsRefresh,
  };
}
