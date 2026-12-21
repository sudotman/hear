# g2p

`misaki-us.json` is the American English lexicon of [misaki](https://github.com/hexgrad/misaki) 0.9.4
(`misaki/data/us_gold.json` and `us_silver.json`, unchanged, as `{"version", "gold", "silver"}`),
Apache-2.0, © hexgrad. Kitten TTS 2 was trained on misaki's G2P; `misaki-en.js` ports its lexicon
stage. The file is fetched only when a Kitten TTS 2 voice loads, and cached with the model files.

To rebuild it from a newer misaki: `pip install misaki`, then merge the two JSON files the same way.
