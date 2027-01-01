# Записи инструментов Nota

Поставляются локально. Только отдельные звуки инструментов. Изменения в Nota — отбор дублей, обрезка тишины и длинных хвостов, сглаживание краёв, выравнивание уровня, сведение в моно кроме рояля, пересчёт в 32 кГц, упаковка в FLAC. В regions.json указаны границы в отсчётах, корневые ноты MIDI, поправки высоты в центах и тихие удары. Для промежуточных высот меняется скорость чтения ближайшего дубля.

- piano — Yamaha C5, Salamander Grand Piano V2, Alexander Holm. [Записи из Tone.js Audio](https://github.com/Tonejs/audio/tree/efd8296360f9526e379bfbe5c1698ff54d6a1d34/salamander), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- steel — University of Iowa, акустическая гитара из [tonejs-instruments, Nicholas Brosowsky](https://github.com/nbrosowsky/tonejs-instruments/tree/622c2f1c32c8cfce4158ddc3eb26e518ddef37e5/samples/guitar-acoustic), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- nylon — [Spanish Classical Guitar](https://freepats.zenvoid.org/Guitar/acoustic-guitar.html#SpanishClassicalGuitar), Roberto / FreePats, выпуск 2019-06-18. [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- clean и drive — Fender, FSBS [Clean](https://github.com/freepats/electric-guitar-FSBS-clean/tree/192cf0d9bf2c4ba6ead8e3524ba3f78818e4fe91) и [Distorted #1](https://github.com/freepats/electric-guitar-FSBS-dist1/tree/bbae17f0ad16f5edd7ec22178d181f3e3f6696fa), FreePats. [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- bass — Yamaha RBX Finger Bass, Andrea Biasior / [FreePats](https://github.com/freepats/electric-bass-YR/tree/8dcb7ea9116f417273ef8c030d15e7b3aa654301). [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- kit — Lars Muldjord, [MuldjordKit](https://www.drumgizmo.org/wiki/doku.php?id=kits:muldjordkit), стереоверсия Roberto / [FreePats](https://github.com/freepats/muldjordkit/tree/719fe72bc6693b94f1229674e202881145ab44ed), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Drum samples provided by DrumGizmo.org.

- violin — 14 отдельных скрипичных звуков из [tonejs-instruments, Nicholas Brosowsky](https://github.com/nbrosowsky/tonejs-instruments/tree/622c2f1c32c8cfce4158ddc3eb26e518ddef37e5/samples/violin), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- vocal и synth — 17 образцов Voice Oohs и 27 образцов Lead 1 Square из FluidR3 GM, Frank Wen, подготовка MIDI.js — [Benjamin Gleitzman и участники](https://github.com/gleitz/midi-js-soundfonts/tree/044fab8e1456bfafc5776e86dfd6bb8697149aef/FluidR3_GM), [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).

Для трёх последних тембров добавлены плавные петли после начала ноты, коррекция настройки и фильтрация по силе нажатия. Воспроизведение петли начинается с отсчёта loopStart и повторяется до отпускания клавиши. Для пересборки используйте Python с NumPy и FFmpeg. Передайте scripts/sustain-bank.py каталог с отдельными MP3 вида violin-69.mp3, vocal-69.mp3, synth-69.mp3. Числа обозначают MIDI-ключи из regions.json. Исходные данные двух последних наборов — поля base64 из voice_oohs-mp3.js и lead_1_square-mp3.js.

При распространении аудио с этими звуками указывайте авторов, ссылки, лицензии и изменения для использованных материалов CC BY. В титры записей с ударными включайте текст «Drum samples provided by DrumGizmo.org.».
