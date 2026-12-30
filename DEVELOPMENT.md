# Разработка Nota

Исходники находятся в публичном репозитории [axocpsz/nota_ai](https://github.com/axocpsz/nota_ai). Используйте отдельную ветку и следуйте [AGENTS.md](AGENTS.md). Сохраняйте локальные изменения пользователей и проверяйте diff перед отправкой. Не добавляйте записи, модели, логи и сгенерированные сборки в Git.

## Рабочее окружение

Установите Node.js 24 с npm. Для настольной разработки на Windows нужны Rust stable x64 MSVC, rustfmt, Clippy, C++ Build Tools, Windows SDK и WebView2. [Требования Tauri](https://v2.tauri.app/start/prerequisites/). Зафиксированные версии приведены в package-lock.json и src-tauri/Cargo.lock.

```sh
npm ci
npm run dev
```

Vite открывает сервер на localhost:5173. Первый запуск скачивает закреплённый файл Basic Pitch из репозитория Spotify. SHA-256 и размер проверяются до записи. Сценарий `scripts/notices.mjs` собирает локальный список лицензий зависимостей. Для полноценной оболочки вместо отдельного сервера выполните `npm run tauri dev` на Windows. В обычном браузере недоступны системные каталоги, кэш Rust и запуск отдельного модуля разделения.

## Проверки

```sh
npm run format:check
npm run typecheck
npm test
npm run build
npm run benchmark
python -m unittest discover -s engine/tests
cargo fmt --manifest-path src-tauri/Cargo.toml --all --check
cargo test --manifest-path src-tauri/Cargo.toml --locked -p nota-storage
cargo clippy --manifest-path src-tauri/Cargo.toml --locked -p nota-storage --all-targets -- -D warnings
```

На Windows добавьте `cargo test --manifest-path src-tauri/Cargo.toml --workspace --locked` и Clippy с `--workspace` вместо `-p nota-storage`. Проверки хранилища отдельно работают и на Linux. Минимальные Python-тесты требуют Python 3.12. Для проверки реальных моделей используйте [отдельное окружение движка](docs/models/DEMUCS.md). Переменная `NOTA_TEST_MODELS` указывает на каталог с двумя проверенными весами. Тест без этих файлов пропускается. Дополнительный сквозной тест на Unix запускается из окружения Python с Demucs.

```sh
cargo test --manifest-path src-tauri/Cargo.toml -p nota-storage real_cpu_worker_round_trip -- --ignored
```

[Playwright](tests/browser/README.md) использует Chromium и FFmpeg для создания тестовых сигналов. Сценарии с тестовым IPC проверяют только поведение клиента. Реальное приложение проверяется в WebView2 отдельным заданием. Для визуальных проверок см. [матрицу снимков](docs/design/QA.md). Синтетические проверки высоты, атаки и длительности описаны в [методике](docs/BENCHMARKS.md).

## Windows x64 и выпуск

Установщик и portable собираются в [GitHub Actions](docs/ci/README.md) на Windows Server 2022 с MSVC. Исполняемый файл находится в `src-tauri/target/release` рабочего каталога runner. Пакет с Python собирается отдельно на Windows. Внутри него нет весов Demucs. Не копируйте программные зависимости с Linux в комплект для Windows.

До версии 1.0 нужны проверка на чистой Windows 11, измерения на целевом компьютере и сверка MIDI в FL Studio. Для отчёта об ошибке укажите сборку, формат входа, частоту дискретизации, выбранную модель, последовательность действий и ожидаемый результат. Уберите личные данные, абсолютные пути и пользовательское аудио.
