// 설치된 패키지에서 브라우저용 AI 실행 파일을 public/ai/lib 로 복사한다. (빌드·개발 시작 전에 자동 실행)
import { cpSync, mkdirSync, rmSync } from "node:fs";
const out = "public/ai/lib";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const copy = (dir, files) => files.forEach((f) => cpSync(`node_modules/${dir}/${f}`, `${out}/${f}`));
copy("onnxruntime-web/dist", ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]);
copy("@mediapipe/face_mesh", ["face_mesh.js", "face_mesh.binarypb", "face_mesh_solution_packed_assets.data", "face_mesh_solution_packed_assets_loader.js", "face_mesh_solution_simd_wasm_bin.js", "face_mesh_solution_simd_wasm_bin.wasm", "face_mesh_solution_wasm_bin.js", "face_mesh_solution_wasm_bin.wasm"]);
console.log("AI 실행 파일을 복사했습니다:", out);
