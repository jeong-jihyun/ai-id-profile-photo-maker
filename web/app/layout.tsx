import type { Metadata, Viewport } from "next";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "portrait.studio 프로필 사진 정리",
  description: "셀카를 이력서와 SNS 규격으로 잘라 저장하는 웹앱. 사진은 기기 밖으로 나가지 않습니다.",
  appleWebApp: { capable: true, title: "portrait.studio", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/icon-180.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f7f8fa", colorScheme: "light" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body>{children}</body></html>;
}
