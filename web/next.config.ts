import type { NextConfig } from "next";
import path from "node:path";

// 사진이 기기 밖으로 나가지 않는다는 약속을 브라우저가 강제하게 한다.
// 다른 서버로 보내는 연결(connect)과 그림 요청(img)을 모두 막는다.
const csp = [
  "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:",
  "form-action 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join("; ");

const dev = process.env.NODE_ENV === "development";

const config: NextConfig = {
  poweredByHeader: false,
  turbopack: { root: path.resolve(".") },
  async headers() {
    if (dev) return [];
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    }];
  },
};
export default config;
