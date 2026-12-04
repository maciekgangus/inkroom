# Client memory benchmark (2026-11-29, Chromium 158.0.8127.18, window 1600x900, dpr 1)

Bytes per element, by bucket. JS heap is read after two forced GCs; `Path2D` and the canvas are native, so they are read from the renderer's private anonymous memory (Pss_Anon). Ex = per element.

| elements | snapshot JSON | 1 raw data (parsed alone) B/el | 1' app heap, home view B/el | 4 retained beyond the parsed strokes B/el | 4 raw JSON string, outside the heap B/el | 4 parse peak, total heap MB | 2 caches in the heap B/el | 2 caches native B/el |
| -------- | ------------- | ------------------------------ | --------------------------- | ----------------------------------------- | ---------------------------------------- | --------------------------- | ------------------------- | -------------------- |
| 5000     | 21.6 MB       | 9874                           | 839                         | -9035                                     | 9376                                     | 119                         | 266                       | 1193                 |
| 20000    | 86.4 MB       | 9845                           | 786                         | -9059                                     | 9166                                     | 255                         | 246                       | 1291                 |

Bucket 3, the undo history: everything left on the board is erased in one grouped step (R-078) and the heap is read again. If the history did not hold the strokes the heap would fall by about (elements erased x bytes per element of bucket 1).

| elements | erased | heap before MB | heap after MB | expected fall MB | actual fall MB | held by history MB | heap after undo MB | heap after one more step MB | native (anon) before / after / after undo / after next step MB |
| -------- | ------ | -------------- | ------------- | ---------------- | -------------- | ------------------ | ------------------ | --------------------------- | -------------------------------------------------------------- |
| 5000     | 4877   | 8.0            | 7.9           | 45.9             | 0.1            | 45.8               | 8.9                | 7.9                         | 83 / 88 / 109 / 93                                             |
| 20000    | 3998   | 22.3           | 20.8          | 37.5             | 1.5            | 36.1               | 34.6               | 17.1                        | 158 / 242 / 479 / 373                                          |

Process memory per scenario (MB): heap / renderer anon / renderer rss / GPU process anon.

| scenario                                             | 5000                       | 20000                       |
| ---------------------------------------------------- | -------------------------- | --------------------------- |
| empty board (any size)                               | 2.8 / 53.8 / 242 / 17.6    | 2.8 / 53.8 / 242 / 17.6     |
| after load, home view                                | 6.8 / 75.8 / 295.5 / 17.7  | 17.8 / 129.7 / 349 / 17.6   |
| home view after a pan (caches of the strokes passed) | 7.3 / 75.5 / 297.1 / 18.7  | 18.2 / 131.2 / 352.4 / 18.7 |
| zoomed out, whole board in view                      | 8.1 / 82.6 / 302.7 / 17.6  | 22.4 / 158.7 / 378.5 / 17.7 |
| after the eraser sweeps                              | 8.9 / 90.8 / 311.5 / 18.7  | 23.2 / 163.4 / 384.1 / 18.7 |
| a fresh zoomed-out page, before erasing everything   | 8 / 82.6 / 302.7 / 17.6    | 22.3 / 157.6 / 377.8 / 17.7 |
| after erasing everything                             | 7.9 / 87.7 / 309.6 / 16.9  | 20.8 / 241.7 / 463.7 / 17.5 |
| after undo of that                                   | 8.9 / 108.9 / 330.1 / 16.8 | 34.6 / 478.7 / 583.5 / 17   |

Load and responsiveness (frame deltas in ms from requestAnimationFrame while the hand tool pans 120 steps; eraser = the time of the pointer-move handler, the hit test and the erase):

|                                              | 5000                             | 20000                                |
| -------------------------------------------- | -------------------------------- | ------------------------------------ |
| load to the first view (s)                   | 2.4                              | 8.7                                  |
| pan, home view: p50 / p95 / max              | 16.7 / 33.3 / 83.4, 9 > 33 ms    | 16.7 / 50 / 83.3, 8 > 33 ms          |
| pan, zoomed out: p50 / p95 / max             | 16.7 / 466.6 / 583.3, 39 > 33 ms | 733.4 / 1233.3 / 1283.2, 119 > 33 ms |
| eraser pointer move: p50 / p95 / max ms      | 0.1 / 0.2 / 0.6                  | 0.2 / 0.4 / 1.6                      |
| elements the sweeps erased                   | 123                              | 135                                  |
| select all + Delete, ms the page was blocked | 274                              | 804                                  |
