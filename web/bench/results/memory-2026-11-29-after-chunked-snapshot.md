# Client memory benchmark (2026-11-29, Chromium 158.0.8127.18, window 1600x900, dpr 1)

Bytes per element, by bucket. JS heap is read after two forced GCs; `Path2D` and the canvas are native, so they are read from the renderer's private anonymous memory (Pss_Anon). Ex = per element.

| elements | snapshot JSON | 1 raw data (parsed alone) B/el | 1' app heap, home view B/el | 4 retained beyond the parsed strokes B/el | 4 raw JSON string, outside the heap B/el | 4 parse peak, total heap MB | 2 caches in the heap B/el | 2 caches native B/el |
| -------- | ------------- | ------------------------------ | --------------------------- | ----------------------------------------- | ---------------------------------------- | --------------------------- | ------------------------- | -------------------- |
| 5000     | 21.6 MB       | 9874                           | 861                         | -9013                                     | 9395                                     | 42                          | 244                       | 1308                 |
| 20000    | 86.4 MB       | 9845                           | 773                         | -9072                                     | 9167                                     | 52                          | 265                       | 1187                 |

Bucket 3, the undo history: everything left on the board is erased in one grouped step (R-078) and the heap is read again. If the history did not hold the strokes the heap would fall by about (elements erased x bytes per element of bucket 1).

| elements | erased | heap before MB | heap after MB | expected fall MB | actual fall MB | held by history MB | heap after undo MB | heap after one more step MB | native (anon) before / after / after undo / after next step MB |
| -------- | ------ | -------------- | ------------- | ---------------- | -------------- | ------------------ | ------------------ | --------------------------- | -------------------------------------------------------------- |
| 5000     | 4877   | 8.0            | 7.9           | 45.9             | 0.1            | 45.8               | 11.0               | 9.8                         | 81 / 88 / 136 / 136                                            |
| 20000    | 3998   | 22.4           | 27.8          | 37.5             | -5.3           | 42.9               | 30.7               | 18.2                        | 155 / 177 / 212 / 140                                          |

Process memory per scenario (MB): heap / renderer anon / renderer rss / GPU process anon.

| scenario                                             | 5000                      | 20000                       |
| ---------------------------------------------------- | ------------------------- | --------------------------- |
| empty board (any size)                               | 2.8 / 53.9 / 241.6 / 17.6 | 2.8 / 53.9 / 241.6 / 17.6   |
| after load, home view                                | 6.9 / 75 / 267.3 / 17.6   | 17.5 / 128.6 / 320.9 / 17.6 |
| home view after a pan (caches of the strokes passed) | 7.3 / 75.5 / 297.2 / 18.7 | 18.1 / 130.9 / 352.6 / 18.7 |
| zoomed out, whole board in view                      | 8.1 / 82.3 / 274.8 / 17.6 | 22.5 / 156 / 376.4 / 17.6   |
| after the eraser sweeps                              | 8.8 / 93.3 / 314.3 / 18.7 | 23.1 / 167.3 / 388.7 / 16.5 |
| a fresh zoomed-out page, before erasing everything   | 8 / 81.2 / 273.8 / 17.6   | 22.4 / 155.2 / 374.6 / 17.6 |
| after erasing everything                             | 7.9 / 87.8 / 310.1 / 17.2 | 27.8 / 176.7 / 233.7 / 17.5 |
| after undo of that                                   | 11 / 136.1 / 357.9 / 17   | 30.7 / 211.6 / 432.1 / 16.8 |

Load and responsiveness (frame deltas in ms from requestAnimationFrame while the hand tool pans 120 steps; eraser = the time of the pointer-move handler, the hit test and the erase):

|                                              | 5000                             | 20000                                |
| -------------------------------------------- | -------------------------------- | ------------------------------------ |
| load to the first view (s)                   | 2.1                              | 6.0                                  |
| pan, home view: p50 / p95 / max              | 16.7 / 16.8 / 33.3, 2 > 33 ms    | 16.7 / 33.3 / 83.3, 6 > 33 ms        |
| pan, zoomed out: p50 / p95 / max             | 16.7 / 466.7 / 616.7, 35 > 33 ms | 733.4 / 1133.3 / 1283.2, 119 > 33 ms |
| eraser pointer move: p50 / p95 / max ms      | 0.1 / 0.2 / 6.2                  | 0.2 / 0.4 / 1.4                      |
| elements the sweeps erased                   | 123                              | 135                                  |
| select all + Delete, ms the page was blocked | 212                              | 594                                  |
