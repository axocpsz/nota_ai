# Nota • Установщики весов для распознавания • Windows x64

Распакуйте ZIP и запустите только нужный EXE. Выберите диск и папку, ознакомьтесь с условиями авторов. После подтверждения нажмите «Установить». В архиве нет весов и движков. Установщики не подписаны, права администратора не нужны.

## Для работы в Nota 0.1.7

**High-resolution Piano Transcription** — Piano CRNN, 154 МБ, ONNX от Ossia. Выберите ту же папку, что в «Настройки → Диски → Дополнительные модели». Если выбрали D:\Audio, файл окажется в D:\Audio\Nota\Models. Перезапустите Nota, откройте «Модели» и выберите Piano CRNN для распознавания фортепиано.
Q. Kong и соавторы, CC BY 4.0. https://huggingface.co/ossia-music/piano-transcription-onnx

## Для отдельных исследовательских движков

Эти три установщика сохраняют проверенные веса в Nota\Models\Research, каждый в свою подпапку. В Nota 0.1.7 они не появятся в выборе модели. Для обычной работы приложения они не нужны. Исполняемое окружение для каждого проекта устанавливается отдельно по инструкциям его авторов.

- **Aria-AMT** — фортепиано, Piano v1, 447 МБ. Для конфигурации medium-double используйте файл Aria-AMT\piano-medium-double-1.0.safetensors.
  https://github.com/EleutherAI/aria-amt
  Карточка источника (CC BY-NC-SA 4.0) https://huggingface.co/datasets/loubb/aria-midi
- **YourMT3+** — несколько инструментов, 543 МБ. Файл YourMT3+\model.ckpt относится к варианту YMT3+ в app.py, эксперимент notask_all_cross_v6_xk2_amp0811_gm_ext_plus_nops_b72.
  https://github.com/mimbres/YourMT3
  Карточка Space (Apache 2.0) https://huggingface.co/spaces/mimbres/YourMT3
- **TabCNN+ · SynthTab** — гитара, 53 МБ. В demo_embedding используется TabCNN с четырёхкратным числом фильтров. Для тестирования нужен файл TabCNN+ SynthTab\SynthTab-Pretrained.pt.
  Проект SynthTab (CC BY-NC 4.0) https://github.com/yongyizang/SynthTab/tree/main/demo_embedding

## Если загрузка прервалась

Нажмите «Скачать веса в браузере», затем «Из файла…» и выберите загруженный файл. Установщик сверит размер и SHA-256 перед сохранением. Файлы .pt и .ckpt могут содержать исполняемые объекты. Установщики не исполняют их. Не открывайте файлы из непроверенных источников в стороннем движке.

SHA256SUMS.txt внутри архива содержит контрольные суммы четырёх EXE. Для ручной проверки в PowerShell в папке распакованного архива выполните Get-FileHash *.exe -Algorithm SHA256.
