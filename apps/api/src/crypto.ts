/**
 * PINのハッシュとトークン。
 * - PIN: HMAC-SHA256(PIN_PEPPER, pin) を、ユーザーごとの塩つきの PBKDF2-SHA256 にかける。
 *   保存形式は `pbkdf2$反復回数$塩$ハッシュ`(反復回数を持つので、あとから強くできる)。
 *   6桁のPINは総当たりで破れるため、守りの中心は「ロック」「レート制限」「PIN_PEPPER を DB と別に持つこと」。
 * - トークン: 32バイトの乱数。DBにはSHA-256だけを保存する。
 */

const ITERATIONS = 10_000;
const enc = new TextEncoder();

const toB64 = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64 = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function derive(pin: string, pepper: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<ArrayBuffer> {
  const hmacKey = await crypto.subtle.importKey('raw', enc.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const peppered = await crypto.subtle.sign('HMAC', hmacKey, enc.encode(pin));
  const base = await crypto.subtle.importKey('raw', peppered, 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
}

export async function hashPin(pin: string, pepper: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const bits = await derive(pin, pepper, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${toB64(salt)}$${toB64(bits)}`;
}

export async function verifyPin(pin: string, pepper: string, stored: string): Promise<boolean> {
  const [kind, iter, salt, hash] = stored.split('$');
  if (kind !== 'pbkdf2' || !iter || !salt || !hash) return false;
  const bits = new Uint8Array(await derive(pin, pepper, fromB64(salt), Number(iter)));
  const want = fromB64(hash);
  if (bits.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < bits.length; i++) diff |= (bits[i] ?? 0) ^ (want[i] ?? 0);
  return diff === 0;
}

/** 存在しないニックネームでも、同じ時間をかけて照合する(時間差で存在を推測されないため) */
export async function dummyVerify(pin: string, pepper: string): Promise<void> {
  await verifyPin(pin, pepper, 'pbkdf2$10000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
}

export function newToken(): string {
  return toB64(crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32))));
}

export async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}
