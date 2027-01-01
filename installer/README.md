## Установщики моделей Nota для Windows x64

**[ZIP четырёх установщиков весов для распознавания](https://github.com/axocpsz/nota_ai/releases/download/preview-0.1.7/Nota-Transcription-Installers-x64.zip)** · [Подробности](https://github.com/axocpsz/nota_ai/blob/main/installer/transcription.md)

Для работы в Nota 0.1.7 используйте High-resolution Piano Transcription (Piano CRNN). Установщики Aria-AMT, YourMT3+ и TabCNN+ · SynthTab сохраняют веса для внешних движков. Эти три модели в приложении пока не запускаются.

**[Отдельный ZIP для Piano CRNN и Demucs 4 и 6](https://github.com/axocpsz/nota_ai/releases/download/models-1/Nota-Model-Installers-x64.zip)**

Распакуйте архив и запускайте только нужные EXE. Basic Pitch уже встроена в приложение. Для Demucs дополнительно нужен [модуль CPU](https://github.com/axocpsz/nota_ai/releases/download/preview-0.1.7/Nota-Engine-cpu-x64.zip). Распакуйте папку `nota-engine` рядом с `nota.exe`.

Здесь только загрузчики весов. Файлы приложения в этот выпуск не входят. Установщики не подписаны. Для первой загрузки нужен интернет.

| Файл | Назначение | Совместимость |
|---|---|---|
| Nota-Piano-CRNN-Setup-x64.exe | Фортепиано, 154 МБ | Нужна [Nota 0.1.5](https://github.com/axocpsz/nota_ai/releases/tag/preview-0.1.5) или новее |
| Nota-Demucs-4-Setup-x64.exe | Вокал, ударные, бас, прочие звуки, 84 МБ | Модуль CPU и Nota с поддержкой Demucs |
| Nota-Demucs-6-Setup-x64.exe | Дополнительно гитара и фортепиано, 55 МБ | Тот же модуль CPU |

1. В Nota откройте **Настройки → Диски → Дополнительные модели**. Выберите папку, например `D:\Audio`.
2. В нужном установщике выберите ту же папку. Проверьте путь `D:\Audio\Nota\Models`. Ознакомьтесь с условиями, затем запустите установку.
3. Откройте **Модели** в Nota. При необходимости перезапустите приложение. Для фортепиано выберите **Авто** или **Фортепиано** при импорте. Для разделения укажите установленную модель Demucs.

### Если загрузка Piano CRNN прерывается

Скачайте [исправленный установщик для 0.1.5](https://github.com/axocpsz/nota_ai/releases/download/models-1/Nota-Piano-CRNN-Setup-x64.exe) заново. Его можно узнать по кнопке **Из файла…**. Переустанавливать Nota не нужно.

- Кнопка **Установить** запускает загрузку через системный curl Windows. При сетевом сбое установщик повторяет запрос через .NET.
- Если оба способа не сработали, нажмите **Скачать ONNX в браузере** или откройте [файл у Ossia](https://huggingface.co/ossia-music/piano-transcription-onnx/resolve/909c172ce0fc045c2953644aa7b9c85a7d428447/piano_transcription.onnx?download=true) на другом компьютере. Сохраните файл вне папки установки.
- В установщике выберите папку из настроек Nota, примите условия, нажмите **Из файла…** и укажите скачанный ONNX. Этот путь работает без сети. После установки откройте **Модели → Проверить Piano CRNN**.
- Ожидается 154 214 202 байта. SHA-256 файла ONNX равен `0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e`. Контрольные суммы самих загрузчиков приведены в SHA256SUMS.txt.

Файлы загружаются напрямую из источников. Установщик проверяет размер и SHA-256 до сохранения. Он не перезаписывает существующие файлы. Для удаления Piano CRNN закройте программу и удалите только `piano_transcription.onnx` из каталога весов. Demucs можно удалить в Nota.

**Условия использования**

- [Piano CRNN](https://zenodo.org/records/4034264) — Qiuqiang Kong, 2020, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Конвертация в ONNX от Ossia](https://huggingface.co/ossia-music/piano-transcription-onnx/tree/909c172ce0fc045c2953644aa7b9c85a7d428447) без переобучения. Для коммерческого использования изучите отдельно условия обучающего набора MAESTRO.
- [Веса Demucs от Meta](https://github.com/facebookresearch/demucs/issues/327#issuecomment-1134828611) предназначены только для научных целей.
