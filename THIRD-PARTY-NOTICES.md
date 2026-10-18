# 第三方授權清單 (THIRD-PARTY-NOTICES)

本檔由 `npm run notices` 離線產生(`scripts/gen-third-party-notices.mjs`),請勿手動編輯。
排除:只在 Node 端使用的原生套件(sharp、@img/*、onnxruntime-node);renderer 打包產物已核對不含它們。
範圍:會進入安裝檔的相依套件(`dependencies` 加上被 `src/` 引用而由 Vite 打包的 devDependencies)及其遞移相依。

## 授權統計

- MIT: 33
- BSD-3-Clause: 10
- Apache-2.0: 8
- ISC: 5
- BSD-2-Clause: 1
- OFL-1.1: 1
- Python-2.0: 1
- BlueOak-1.0.0: 1

## 執行環境與資產

- Electron(MIT)與 Chromium:安裝檔隨附 `LICENSE.electron.txt` 與 `LICENSES.chromium.html`,打包後請確認存在。
- Whisper `onnx-community/whisper-*` 模型:**授權待確認**,尚未確認再散佈條款。
- MediaPipe `face_landmarker.task` 模型與 wasm:**授權待確認**(wasm 隨 `@mediapipe/tasks-vision` 發行,Apache-2.0;模型檔另計)。
- `src/renderer/src/lib/teleprompter/` 六個檔案源自 flowprompt-v3:**授權待確認**(作者表示為自己所寫,仍待補書面確認)。

## 套件清單

| 套件 | 版本 | 授權 | 來源 |
|---|---|---|---|
| @electron-internal/extract-zip | 1.0.5 | BSD-2-Clause | https://github.com/electron/extract-zip |
| @electron/get | 5.1.0 | MIT | https://github.com/electron/get |
| @fontsource-variable/noto-sans-tc | 5.3.0 | OFL-1.1 | https://github.com/fontsource/font-files |
| @huggingface/jinja | 0.5.10 | MIT | https://github.com/huggingface/huggingface.js |
| @huggingface/tokenizers | 0.2.0 | Apache-2.0 | https://github.com/huggingface/tokenizers.js |
| @huggingface/transformers | 4.3.1 | Apache-2.0 | https://github.com/huggingface/transformers.js |
| @koromix/koffi-win32-x64 | 3.3.3 | MIT | https://github.com/Koromix/koffi |
| @mediapipe/tasks-vision | 1.1.0 | Apache-2.0 | http://mediapipe.dev |
| @napi-rs/canvas | 1.0.11 | MIT | https://github.com/Brooooooklyn/canvas |
| @napi-rs/canvas-win32-x64-msvc | 1.0.11 | MIT | https://github.com/Brooooooklyn/canvas |
| @protobufjs/aspromise | 1.1.2 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/base64 | 1.1.2 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/eventemitter | 1.1.1 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/fetch | 1.1.1 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/float | 1.0.2 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/path | 1.1.2 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause | https://github.com/dcodeIO/protobuf.js |
| @protobufjs/utf8 | 1.1.2 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| @types/node | 24.19.1 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| argparse | 2.0.1 | Python-2.0 | nodeca/argparse |
| builder-util-runtime | 9.7.0 | MIT | https://github.com/electron-userland/electron-builder |
| debug | 4.4.3 | MIT | git://github.com/debug-js/debug |
| dexie | 4.4.6 | Apache-2.0 | https://github.com/dexie/Dexie.js |
| electron | 44.7.0 | MIT | https://github.com/electron/electron |
| electron-updater | 6.8.9 | MIT | https://github.com/electron-userland/electron-builder |
| env-paths | 3.0.0 | MIT | sindresorhus/env-paths |
| fflate | 0.8.3 | MIT | https://github.com/101arrowz/fflate |
| flatbuffers | 25.9.23 | Apache-2.0 | https://github.com/google/flatbuffers |
| fs-extra | 10.1.0 | MIT | https://github.com/jprichardson/node-fs-extra |
| graceful-fs | 4.2.11 | ISC | https://github.com/isaacs/node-graceful-fs |
| guid-typescript | 1.0.9 | ISC | https://github.com/NicolasDeveloper/guid-typescript |
| js-yaml | 4.3.2 | MIT | nodeca/js-yaml |
| jsonfile | 6.2.1 | MIT | git@github.com:jprichardson/node-jsonfile |
| koffi | 3.3.3 | MIT | https://github.com/Koromix/koffi |
| lazy-val | 1.0.5 | MIT | develar/lazy-val |
| lodash.escaperegexp | 4.1.2 | MIT | lodash/lodash |
| lodash.isequal | 4.5.0 | MIT | lodash/lodash |
| long | 5.3.2 | Apache-2.0 | https://github.com/dcodeIO/long.js |
| lucide-react | 1.52.0 | ISC | https://github.com/lucide-icons/lucide |
| ms | 2.1.3 | MIT | vercel/ms |
| onnxruntime-common | 1.31.0-dev.20260911-2a43ec07e | MIT | https://github.com/Microsoft/onnxruntime |
| onnxruntime-web | 1.31.0-dev.20260914-8d85527a0 | MIT | https://github.com/Microsoft/onnxruntime |
| pdfjs-dist | 6.4.299 | Apache-2.0 | https://github.com/mozilla/pdf.js |
| platform | 1.3.6 | MIT | bestiejs/platform.js |
| progress | 2.0.3 | MIT | git://github.com/visionmedia/node-progress |
| protobufjs | 7.6.6 | BSD-3-Clause | protobufjs/protobuf.js |
| react | 19.3.0 | MIT | https://github.com/react/react |
| react-dom | 19.3.0 | MIT | https://github.com/react/react |
| sax | 1.6.1 | BlueOak-1.0.0 | ssh://git@github.com/isaacs/sax-js |
| scheduler | 0.28.0 | MIT | https://github.com/react/react |
| semver | 7.7.4 | ISC | https://github.com/npm/node-semver |
| semver | 7.8.5 | ISC | https://github.com/npm/node-semver |
| sumchecker | 3.0.1 | Apache-2.0 | https://github.com/malept/sumchecker |
| tailwindcss | 4.3.3 | MIT | https://github.com/tailwindlabs/tailwindcss |
| tiny-typed-emitter | 2.1.0 | MIT | https://github.com/binier/tiny-typed-emitter |
| undici | 7.30.0 | MIT | https://github.com/nodejs/undici |
| undici-types | 7.24.6 | MIT | https://github.com/nodejs/undici |
| universalify | 2.0.1 | MIT | https://github.com/RyanZim/universalify |
| zustand | 5.0.15 | MIT | https://github.com/pmndrs/zustand |
