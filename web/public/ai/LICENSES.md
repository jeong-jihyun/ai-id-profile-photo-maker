# 앱이 쓰는 AI 파일 (모두 기기 안에서만 실행)
| 파일 | 출처 | 라이선스 |
|---|---|---|
| `modnet-photographic-v1.onnx` | [MODNet](https://github.com/ZHKKKe/MODNet) 인물 배경 분리. ONNX 파일은 [HivisionIDPhotos](https://github.com/Zeyi-Lin/HivisionIDPhotos) 배포본 | Apache-2.0 |
| `u2netp.onnx` | [U²-Net](https://github.com/xuebinqin/U-2-Net) 사람 덩어리 찾기(작은 판). ONNX 파일은 [rembg](https://github.com/danielgatis/rembg) 배포본 | Apache-2.0 |
| `lib/face_mesh*` | npm `@mediapipe/face_mesh` 얼굴 위치 찾기 | Apache-2.0 |
| `lib/ort*` | npm `onnxruntime-web` 실행기 | MIT |

`lib/`는 저장소에 넣지 않고 `scripts/copy-ai.mjs`가 설치된 패키지에서 복사한다.
