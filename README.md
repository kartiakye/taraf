# Taraf

**Rough guitar in, finished record out. Then hear the same performance on piano, strings, flute or esraj.**

Try it: **https://kartiakye.github.io/taraf/**

Record on a phone or laptop mic. Taraf repairs clipping, removes hum, noise and knocks, and mixes the guitar. It then works out the notes, chords, key and beat, and arranges them for other instruments. Everything runs in the browser and nothing is uploaded.

On an esraj, the *taraf* are the strings nobody touches. They ring because the bowed string rings.

## Run it yourself

There is no build step. Any static file server works.

```sh
node tools/serve.js            # then open http://localhost:8080 (the ONNX runtime loads from jsDelivr)
```

From the command line (needs Node 22 and ffmpeg):

```sh
npm install
node tools/taraf.js take.m4a --look warm --with piano,esraj --midi
npm test
```

## What is inside

| Step | How | Where |
|---|---|---|
| Clipped peaks, clicks | Autoregressive interpolation (Janssen) | `js/engine/repair.js` |
| Mains hum | Frequency-locked measurement and subtraction | `js/engine/dehum.js` |
| Noise, knocks, echo | Band-split recurrent network predicting a complex mask, trained for this project (1 M parameters, 4 MB) | `js/engine/denoise.js`, `training/` |
| Tone, dynamics, room, loudness | Matched EQ against clean guitars, compression, convolution room, BS.1770 loudness, look-ahead limiter | `js/engine/master.js` |
| Notes | Guitar note network trained for this project, combined with Spotify's Basic Pitch | `js/engine/guitarnotes.js`, `transcribe.js` |
| Beat, key, chords, melody | Dynamic programming and Viterbi | `js/engine/harmony.js` |
| Parts for each instrument | Voice leading, breathing, pedalling, meend | `js/engine/arrange.js` |
| Sound | Sampler with continuous pitch lines; 15 modelled sympathetic strings for the esraj | `js/engine/synth.js` |

## Measured results

On recordings kept out of training, with damage added artificially (24 clips per row, SI-SDR, higher is better):

| | Raw | Spectral gate | Taraf |
|---|--:|--:|--:|
| Steady noise | 9.1 dB | 9.8 dB | **13.1 dB** |
| Knocks and bumps | 13.6 dB | 9.7 dB | **20.4 dB** |
| Both, plus light echo | 8.5 dB | 8.3 dB | **11.2 dB** |

Note detection (onset F1, 50 ms):

| | Basic Pitch | Taraf |
|---|--:|--:|
| Three clean pieces with scores | 0.83 | **0.95** |
| 24 takes on unseen guitars, mostly noisy | 0.56 | **0.73** |

Thresholds were chosen on the same note-detection clips, so treat those as slightly optimistic. There has been no listening test.

## Limits

It is made for solo guitar. Voices get smeared, bass guitar notes below low E are treated as rumble, and dense strumming or heavy distortion gives more wrong notes. The esraj is an imitation built from erhu recordings plus modelled strings, because no freely licensed esraj recordings were available.

## Training

`training/` holds the scripts. They render virtual guitar performances from sample libraries, damage them with real noise, and train both networks on a CPU. Paths at the top of `bank.py` point at the sample repositories listed in [the credits](https://kartiakye.github.io/taraf/how.html#credits).

## Licence

Code: MIT. Sounds keep their own licences: Salamander Grand Piano is CC BY 3.0 (Alexander Holm); VSCO 2 CE, Shinyguitar, the Karoryfer cello and the erhu are CC0. Basic Pitch is Apache 2.0 (Spotify), ONNX Runtime is MIT (Microsoft), Anek is OFL 1.1 (Ek Type).
