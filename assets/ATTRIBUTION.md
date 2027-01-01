# Графика и шрифты Nota

| Материал | Происхождение | Условия |
|---|---|---|
| `branding/*.svg`, PNG, ICO и BMP | Оригинальные знак, слово NOTA, заставка и оформление NSIS для проекта Nota | Собственная графика проекта. Контуры построены геометрически |
| `src/components/Folder.tsx` | Векторная папка, карточки и светодиоды Nota | Оригинальная графика, исходные изображения в сборку не встроены |
| `images/cassette.svg`, `textures/perforation.svg` | Оригинальная иллюстрация и узор Nota | Собственная графика проекта. Внешних растровых вложений нет |
| `icons/fretboard.svg`, `icons/spectrum.svg`, `icons/tracks.svg` | Оригинальные пиктограммы Nota | Собственная графика проекта |
| Значки пакета `lucide-react` | [Lucide Icons and Contributors](https://github.com/lucide-icons/lucide), часть значков происходит из Feather, Cole Bemis | [ISC и MIT, полный текст](icons/Lucide-LICENSE.txt) |
| `fonts/inter-*.woff2` | [The Inter Project Authors](https://github.com/rsms/inter), [Fontsource Variable Inter 6.0.1](https://www.npmjs.com/package/@fontsource-variable/inter/v/6.0.1). Латиница и кириллица, прямая ось wght | [SIL Open Font License 1.1](fonts/Inter-OFL.txt) |
| `fonts/ibm-plex-mono-*.woff2` | [IBM Corp.](https://github.com/IBM/plex), [Fontsource IBM Plex Mono 6.0.1](https://www.npmjs.com/package/@fontsource/ibm-plex-mono/v/6.0.1). Латиница и кириллица, прямые 400 и 500 | [SIL Open Font License 1.1](fonts/IBMPlexMono-OFL.txt), зарезервированное имя Plex |
| Нотные знаки Bravura | [Steinberg Media Technologies GmbH](https://github.com/steinbergmedia/bravura), [Fontsource Bravura 6.0.0](https://www.npmjs.com/package/@fontsource/bravura/v/6.0.0) | [SIL Open Font License 1.1](fonts/Bravura-OFL.txt), зарезервированное имя Bravura |
| `design/concepts.svg`, `references/moodboard.svg` | Собственные эскизы для обсуждения дизайна Nota | Для документации. Ссылки ведут на страницы правообладателей |

Файлы WOFF2 взяты без изменений из архивов Fontsource. Приложение использует локальные начертания. При распространении поставлять с ними тексты лицензий и уведомления об авторских правах. Образцы формы и композиции перечислены в [исследовании](../docs/design/REFERENCES.md). Фотографии и логотипы других производителей, файлы NDot и NType не распространяются. Nota — независимый проект.

## Синтезатор

`soundfonts/Nota.sf2` — собственный банк проекта Nota в формате SoundFont 2.01. [Генератор](../scripts/instrument-bank.mjs) формирует монофонические тембры из гармонических составляющих. В нём нет внешних банков, записанных произведений или сторонних сэмплов. Разрешение на распространение сторонних звуков для этого банка не требуется.

Записи рояля, гитар, баса и ударных в `instruments` поставляются отдельно от SF2. См. [источники, авторов и условия использования](instruments/CREDITS.md).
