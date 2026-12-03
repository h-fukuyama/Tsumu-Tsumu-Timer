/** Cloudflare Workers の環境(wrangler.toml の bindings と秘密の値) */
export type Bindings = {
  DB: D1Database;
  /** PINのハッシュに混ぜる、サーバーだけが持つ秘密の値 */
  PIN_PEPPER: string;
};

/** ログイン中のユーザー(認証ミドルウェアが入れる) */
export type AuthUser = {
  id: string;
  nickname: string;
  icon: string | null;
  mustChangePin: boolean;
  updatedAt: number;
  tokenHash: string;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: { user: AuthUser };
};
