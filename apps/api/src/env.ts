/** Cloudflare Workers の環境(wrangler.toml の bindings と秘密の値) */
export type Bindings = {
  DB: D1Database;
  /** PINのハッシュに混ぜる、サーバーだけが持つ秘密の値 */
  PIN_PEPPER: string;
};
