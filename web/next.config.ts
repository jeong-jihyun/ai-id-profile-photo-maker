import type { NextConfig } from "next";
import path from "node:path";

// 사진이 기기 밖으로 나가지 않는다는 약속을 브라우저가 강제하게 한다.
// 다른 서버로 보내는 연결(connect)과 그림 요청(img)을 모두 막는다.
const csp = [
  "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:",
  "form-action 'self'",
  "worker-src 'self' blob:",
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
        // 배경 지우기 AI가 CPU 여러 개를 함께 쓰게 해 준다
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
      ],
    }, {
      // 큰 AI 파일은 한 번만 내려받는다. 파일을 바꾸면 이름의 버전도 바꿀 것.
      source: "/ai/:file(.*onnx)",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }, {
      source: "/ai/lib/:file*",
      headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
    }, {
      source: "/sw.js",
      headers: [{ key: "Cache-Control", value: "no-cache" }],
    }];
  },
};
export default config;
