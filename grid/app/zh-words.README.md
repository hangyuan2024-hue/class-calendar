# zh-words.txt：朗读用的词表（词 词频[词性] 拼音）

`lite-engine.js` 用它切词、给每个字标拼音。没写拼音的词就逐字照单字念。

- 念错了怎么改：在 `grid/tools/zh-words/fix.txt` 加一行「词 拼音」（比如 `行政楼 xing2 zheng4 lou2`），再跑
  `cd grid/tools/zh-words && python3 make.py <模型的 tokens.txt> && cp zh-words.txt ../../app/`（要 `pip install jieba pypinyin pypinyin-dict`）。
  同时把 `lite-engine.js` 最后的 `VER` 加一（服务器上存的旧声音就不再用），并在 `grid/test/zh-poly.txt` 里加一条。
- 要看前后文的字（地、得、为、长、还、只、数、行…）：改 `lite-engine.js` 里的 `context()`。

来源：词和词频来自 jieba（MIT）；拼音来自 pypinyin（MIT），部分按 CC-CEDICT（CC BY-SA 4.0，https://cc-cedict.org/ ）和现代汉语规范读音改过。本词表同样按 CC BY-SA 4.0 提供。
