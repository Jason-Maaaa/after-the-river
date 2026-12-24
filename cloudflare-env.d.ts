declare namespace Cloudflare {
  interface Env {
    DEEPSEEK_API_KEY?: string;
    MODEL_API_URL?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
