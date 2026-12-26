import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "portrait.studio 프로필 사진 정리", short_name: "portrait.studio", description: "셀카를 이력서와 SNS 규격의 프로필 사진으로 정리합니다. 사진은 기기 밖으로 나가지 않습니다.",
    id: "/", start_url: "/", display: "standalone", lang: "ko", background_color: "#f7f8fa", theme_color: "#f7f8fa",
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-mask.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
  };
}
