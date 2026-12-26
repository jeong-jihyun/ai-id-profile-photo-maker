# PRJ-0042 | 프로필 사진 정리 도구

셀카를 SNS·이력서용 규격으로 자르고, 단순한 배경을 제한적으로 교체하며, 밝기를 조정하는 Python CLI 도구입니다.

> 현재 Python 구현은 AI 사진 생성 서비스가 아닙니다. 얼굴 자동 인식, 생성형 AI, 피부·얼굴 보정, 공식 증명사진 제출 적합성 검증 기능은 없습니다.

## 문서 및 디자인

- [제품 기획 및 디자인 기준 v2.0](docs/PRJ-0042_제품기획-및-디자인-기준_v2.0.md)
- [Clean Portrait Studio 모바일 디자인·프로토타입 명세 v1.0](docs/PRJ-0042_Clean-Portrait-Studio_모바일-디자인-및-프로토타입_v1.0.md)
- [디자인 기준](docs/design.md)
- [모바일 인터랙티브 프로토타입](docs/모바일%20인터랙티브%20프로토타입%20디자인%20시안용.html)

## 모바일 프로토타입 실행

HTML 파일을 내려받아 모바일 또는 데스크톱 브라우저에서 열면 됩니다. 사진 선택, 얼굴 영역 좌표 입력, 출력 규격 선택, 배경색/밝기 조정, 미리보기 및 PNG 저장이 브라우저 안에서 동작합니다. 이미지 파일은 이 프로토타입에서 서버로 전송되지 않습니다.

프로토타입의 배경 분리는 가장자리 색상 기반의 단순 데모 알고리즘입니다. 실제 인물 세그멘테이션이나 AI 기능으로 간주하지 마세요.

## 현재 CLI

```bash
pip install -r requirements.txt
python -m profilephoto sample/selfie.jpg --preset resume_3x4 --face 300,250,300,400 --color blue --out result.jpg
```

지원 프리셋: `linkedin` 800×800, `resume_3x4` 354×472, `id_35x45` 413×531(연습용).
