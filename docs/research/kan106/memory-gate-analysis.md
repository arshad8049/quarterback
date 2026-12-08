# KAN-106: memory analysis of the cold-admission gate on P-Mac (for the ruling asked in 10965)

**Estimate, not validation.** Every runtime figure below is an estimate from source code and the GGUF header; none was measured with a model loaded.

> **Senior decision 10967.** The senior chose option **(b)**, the launch procedure only, with the **unchanged 13.0 GiB cold gate** (`cold_runtime_bytes` 11.0 GiB + `reserve_bytes` 2.0 GiB). Option (c) was **not** approved; it is kept in §5 only as the analysis that was submitted. The clean-run probabilities in the earlier draft were removed: no experiment or statistical model supports them.

**Research only. No model contact.** Nothing here ran `ollama`, called any Ollama endpoint or loaded a model. The inputs are the repository, public source code at pinned tags, the public Qwen config, a read-only parse of the local GGUF header (metadata and tensor table only), and read-only host queries (`sysctl`, one Metal device-property query, `man purge`). `plan.json` and all code are unchanged.

Each claim is marked as one of:
- **[source]**: read in code or documentation at a pinned revision (cited);
- **[measured]**: read on the owner's Mac without a model load;
- **[owner]**: the owner's own figures given in KAN-106;
- **[inference]**: my reasoning, with its uncertainty stated.

## 0. Summary

| Quantity | Value | Kind |
|---|---|---|
| Frozen cold requirement | `cold_runtime_bytes` 11811160064 (11.0 GiB) + `reserve_bytes` 2147483648 (2.0 GiB) = **13.0 GiB** | [source] plan.json |
| Owner host "available" (free + inactive), VS Code open | **~8.1 GiB** | [owner] |
| Same with VS Code closed | **~10.4 GiB** | [owner] |
| Estimated incremental runtime of `qwen2.5-coder:14b` Q4_K_M at num_ctx 8192 under Ollama 0.40.16 on Metal | **~10.4 GiB central, range 10.3 to 11.2 GiB** at load time | [inference from source + GGUF] |
| Unbudgeted growth after load: llama-server host prompt cache (on by default for chat models, 8192 MiB cap) | **0 to 8 GiB**, anonymous memory, grows with prompts | [source] |
| Metal working-set limit on this Mac (`recommendedMaxWorkingSetSize`) | 14302248960 B = 13.32 GiB | [measured] |

**Findings:**
- The frozen 11 GiB is a documented estimate (weights + KV, plan §4 / `cold_runtime_estimate`), not measured. It is about 0.6 GiB above my central **load-time** estimate and inside its range; that is agreement between two estimates, not validation.
- The model's Metal buffers are **wired** once loaded, so the pre-load "available" must actually cover them.
- At ~8.1 GiB the model does **not** fit without compressing or swapping about 2 to 3 GiB of application memory. Pressure escalation is likely.
- At ~10.4 GiB the estimated margin is about zero.
- 13.0 GiB is probably reachable, if at all, only from a fresh boot.
- No defensible revision of the two numbers admits the ~8.1 GiB state.

## 1. Where 11811160064 came from

`git log --all -S 11811160064` finds it first in these commits:
- `9bdbfa6` / `2a43693`, "KAN-106 10838 (green): offline v2 harness (fake model only) and plan revision 3", 2026-11-26.
- The red test commit before them is `5ba2f66` / `bfb02f5`.
- The commit message describes it as "cold = frozen 11 GiB runtime estimate + reserve; disk size never used".

The only stated basis is in the plan itself:
- `plan.json` (`cold_runtime_estimate`, added in `2a43693`): "11 GiB = weights 8,988,124,298 B (Q4_K_M file; /api/tags size) + f16 KV cache 48 layers x 8 KV heads x 128 dims x 2 (K,V) x 2 B x 8192 tokens = 1.5 GiB + compute buffers, rounded up. An estimate, NOT measured: measuring needs a model load, which is a model call."
- `docs/research/kan106/eval-plan-v2.md` §4 says the same: "provisional, conservative engineering admission assumption, not a measurement".
- Nothing in `docs/review/` or elsewhere in `docs/research/kan106/` measures it.
- So the basis **was documented**: a documented estimate (weights + KV, plan §4 / `cold_runtime_estimate`), not measured.
- `docs/onboarding.md`'s "about 11.1 GiB" is a different gate (the `claude-code` sandbox admission) and is unrelated.

**Decomposition of the frozen number:**
- 8988124298 (weights as listed) + 1610612736 (KV) = 10598737034 B = 9.871 GiB.
- That leaves an **implicit allowance of 1212423030 B ≈ 1.13 GiB** for compute buffers, runner overhead and rounding.
- The 8988124298 B from `/api/tags` is the sum of all manifest layers. The weights blob alone is 8988110784 B. The extra 13514 B are template, system, license and config, which is immaterial.

There is no earlier measured evidence:
- The 2026-11-19 eval-v1 batch ran this model with `num_ctx: 8192` (`intent/staged.js` at `881a51a`, `options: { temperature: 0, num_ctx: 8192 }`). Seven items completed with L1 in 25 to 48 s.
- That README records neither the host nor any memory telemetry.
- So it shows the model *has* run at this context, probably on this Mac, but not under what memory state, and with no pressure or swap data. It is weak evidence only.

## 2. Runtime memory estimate (qwen2.5-coder:14b Q4_K_M, num_ctx 8192, Ollama 0.40.16, Metal)

### 2.1 Architecture and weights (GGUF header, read-only) [measured]
The local blob was located from the manifest at `~/.ollama/models/manifests/registry.ollama.ai/library/qwen2.5-coder/14b`:
- The model layer is `sha256:ac9bc7a69dab…`, 8988110784 B.
- The manifest's own digest is `9ec8897f…`, the pinned digest.

Only the GGUF header (KV metadata and tensor table, the first 5967786 bytes) was parsed with a small Python script. No tensor data was read.

- `qwen2.block_count` = 48, `embedding_length` = 5120, `attention.head_count` = 40, `attention.head_count_kv` = 8. So head_dim = 5120 / 40 = 128.
- `feed_forward_length` = 13824, `context_length` = 32768, vocab = 152064 tokens.
- These match the public config ([Qwen2.5-Coder-14B-Instruct config.json](https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct/blob/main/config.json): `num_hidden_layers` 48, `num_attention_heads` 40, `num_key_value_heads` 8, `hidden_size` 5120, `intermediate_size` 13824, `vocab_size` 152064).
- 579 tensors: 289 Q4_K (6843432960 B), 49 Q6_K (2135347200 B), 241 F32 (3362816 B).
  - **Tensor data = 8982142976 B = 8.365 GiB.**
  - `token_embd.weight` (Q4_K) is 437944320 B. `output.weight` (Q6_K) is 638668800 B.

### 2.2 What Ollama 0.40.16 actually runs [source]
Tag `v0.40.16` = commit [`d63b702`](https://github.com/ollama/ollama/tree/d63b702609c4300a2ca07be2bdb0adb9834725e5), the commit the senior verified in 10940.

**Ollama 0.40.16 no longer has its own Go runner or memory estimator for GGUF models.** It spawns upstream llama.cpp `llama-server`, pinned by [`LLAMA_CPP_VERSION`](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/LLAMA_CPP_VERSION) to **b12177** (commit [`6c01da6`](https://github.com/ggml-org/llama.cpp/tree/6c01da6278ab6c69ed67d9124806b50d2b299ba7)). See [`llm/server.go` L104-118](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/llm/server.go#L104-L118) ("All GGUF models are served via the upstream llama-server subprocess").

Launch flags are in [`llm/llama_server.go` L395-440](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/llm/llama_server.go#L395-L440):
- **`-c num_ctx × numParallel`**: with `QB_MODEL_CONCURRENCY=1` and `OLLAMA_NUM_PARALLEL` defaulting to 1 ([`envconfig/config.go` L277](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/envconfig/config.go#L277)), this is `-c 8192 -np 1`.
- **KV cache type:** `--cache-type-k/-v` is passed only if `OLLAMA_KV_CACHE_TYPE` is set. Otherwise llama.cpp's default applies, which is **f16** ([common.h L597](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/common/common.h#L597); Ollama's help text also says "default: f16", [config.go L319](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/envconfig/config.go#L319)).
- **Flash attention:** with `OLLAMA_FLASH_ATTENTION` unset, Ollama passes `--flash-attn auto`, and Metal is listed as FA-capable ([`llama_server.go` L636-661](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/llm/llama_server.go#L636-L661); [`ml/device.go` L275-287](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/ml/device.go#L275-L287)). Expect FA on. [inference: llama.cpp's `auto` resolves to on for this head size on Metal; the load log would confirm it.]
- **Batch:** the scheduler raises `num_batch` to 1024 for contexts over 4096 only if Ollama's available memory is at least about 13.27 GiB. The rule is predicted ≤ 75% of available and 768 MiB ≤ 80% of available − predicted ([`server/sched.go` L845-935](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/server/sched.go#L845-L935)). On this host that is essentially never true, so **ubatch stays 512**. [inference from source]
- **Layer placement:** llama.cpp `--fit` (default on, 1024 MiB target margin, [common.h L485-490](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/common/common.h#L485-L490)) sizes the offload against the Metal device's free memory. That is `recommendedMaxWorkingSetSize − currentAllocatedSize` ([`ggml-metal-device.m` L1501-1508](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/ggml/src/ggml-metal/ggml-metal-device.m#L1501-L1508)), here 13.32 GiB [measured]. ~10.4 GiB + 1 GiB margin fits, so expect **all 49 layers on Metal**. Note that `--fit` looks at the GPU working-set limit, **not** at host free memory, so llama.cpp does not protect the host from pressure.
- **mmap:** Ollama's darwin "free" is `total − (active + inactive + speculative + wired + compressor) + purgeable + file-backed` ([`discover/gpu_info_darwin.m` L17-43](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/discover/gpu_info_darwin.m#L17-L43)), which is ≈ free + purgeable + file-backed.
  - For an integrated GPU the scheduler uses the smaller of that and the Metal free memory ([`sched.go` L957-975](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/server/sched.go#L957-L975)).
  - If that is below its own prediction `PredictServerVRAM` = blob size + f16 KV = **9.871 GiB** ([`llama_server.go` L2851-2870](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/llm/llama_server.go#L2851-L2870)), Ollama **disables mmap** (`--load-mode none`, reason `metal_partial_offload`) ([`sched.go` L1167-1210](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/server/sched.go#L1167-L1210)).
  - In the owner's 8.1 GiB state (≈ 4.5 free + 3.8 file-backed ≈ 8.3 GiB by Ollama's formula) mmap would be **off**, so the weights become anonymous memory rather than file-backed pages. [inference from source] The total size does not change; only the page type does.

### 2.3 Component estimate

| Component | Bytes / GiB | Basis |
|---|---|---|
| Weights (tensor data) | 8982142976 = **8.365 GiB** | [measured] GGUF tensor table |
| KV cache, f16, 8192 tokens | 48 × 8 × 128 × 2 (K,V) × 2 B × 8192 = 1610612736 = **1.500 GiB** (196608 B/token) | [source] arch + default f16 |
| Metal compute buffer, FA on, ubatch 512 | **~0.30 to 0.35 GiB**. It is dominated by the logits tensor, 152064 × 512 × 4 B = 0.290 GiB, because llama.cpp reserves the graph for a full ubatch of outputs. | [inference] |
| … if FA were off | **~0.9 to 1.0 GiB**: adds the KQ matrix, 40 heads × 8192 × 512 × 4 B = 0.625 GiB | [inference] |
| CPU compute/output buffers, llama-server process (Metal pipelines, 152k-token vocab and merges, HTTP) | **~0.15 to 0.35 GiB** | [inference] |
| **Total incremental at load** | **central ~10.4 GiB (10.44); range ~10.3 to 11.2 GiB** | |
| Ollama's own prediction (no compute/overhead) | 10598723520 = 9.871 GiB | [source] |
| Frozen assumption | 11.0 GiB | plan |

**Post-load growth not in any of the above: the llama-server host prompt cache.** [source]
- Ollama passes `--cache-ram 0` only for "decision" models ([`llama_server.go` L404-411](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/llm/llama_server.go#L404-L411)).
- For a normal chat model, llama.cpp b12177's default applies: **`cache_ram_mib = 8192`** ([common.h L644](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/common/common.h#L644); [arg.cpp L1686-1693](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/common/arg.cpp#L1686-L1693); [PR #16391](https://github.com/ggml-org/llama.cpp/pull/16391): "The cache is stored in regular RAM").
- When a new task arrives, the previous slot's KV state is copied into this cache ([server-context.cpp L1883-1900](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/tools/server/server-context.cpp#L1883-L1900)).
- At b12177 the token limit grows dynamically up to the size cap ([server-task.cpp L1924-1936](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/tools/server/server-task.cpp#L1924-L1936)).

At ~192 KiB per cached token, a 3000-token prompt saves ~0.55 GiB. Across a 12-item batch this can plausibly accumulate **several GiB** of anonymous, non-wired memory, up to 8 GiB. [inference]

Consequences:
- The cold rule charges only the load, and the warm rule charges only a 2 GiB reserve.
- The per-item pressure and swap-growth checks *will* catch this growth (the item becomes `resource_blocked`, never a model failure), but it can also slow an item mid-run (Q4 time).
- llama-server inherits Ollama's environment (`cmd.Env = os.Environ()`, [`llama_server.go` L486](https://github.com/ollama/ollama/blob/d63b702609c4300a2ca07be2bdb0adb9834725e5/llm/llama_server.go#L486)), and `--cache-ram` reads `LLAMA_ARG_CACHE_RAM`. So setting `LLAMA_ARG_CACHE_RAM=0` on the Ollama server, the same way `OLLAMA_KEEP_ALIVE` is set, should disable the cache. [inference: not tested]
- That would be a recorded server-environment setting for the window. It does not change the model, context or numerics, but it is **not invisible setup**: disabling the prompt cache could change per-item timings (prompt reprocessing instead of cache reuse), so it would have to be disclosed with any timing result.

## 3. How macOS accounts for the loaded model

**Source facts:**
- **[source]** ggml-metal wraps the weights (mmap'd or host-allocated) in `MTLBuffer`s via `newBufferWithBytesNoCopy … StorageModeShared`. It allocates the KV and compute buffers as Metal buffers too ([`ggml-metal-device.m` L2184-2190, L2253](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/ggml/src/ggml-metal/ggml-metal-device.m#L2184-L2253)).
- **[source]** It adds every buffer to an `MTLResidencySet` and calls `requestResidency` (on by default; `GGML_METAL_NO_RESIDENCY` disables it) ([L1266-1268, L2085-2105](https://github.com/ggml-org/llama.cpp/blob/6c01da6278ab6c69ed67d9124806b50d2b299ba7/ggml/src/ggml-metal/ggml-metal-device.m#L2085-L2105)).
- **[source]** The PR that introduced this states its purpose: "Using residency sets makes the allocated memory **stay wired**" ([llama.cpp PR #11427](https://github.com/ggml-org/llama.cpp/pull/11427)).
- **[source]** Apple's API reference describes `recommendedMaxWorkingSetSize` as the approximate GPU allocation possible "without affecting its runtime performance" and `MTLResidencySet.requestResidency` as making allocations resident ([Apple: recommendedMaxWorkingSetSize](https://developer.apple.com/documentation/metal/mtldevice/recommendedmaxworkingsetsize), [Apple: MTLResidencySet](https://developer.apple.com/documentation/metal/mtlresidencyset)). I did not fetch these pages this session; the wiring claim rests on the llama.cpp source and PR.

**Measured on this Mac (no model):**
- `recommendedMaxWorkingSetSize` = 14302248960 B (13.32 GiB, ~74% of RAM).
- `maxBufferLength` = 10726686720 B (9.99 GiB). The 8.37 GiB weight span fits in one buffer.
- `iogpu.wired_limit_mb` = 0 (OS default).
- Page size is 16384 B.

**So [inference, strongly supported]:**
- After load, about **10.1 GiB** (weights + KV + Metal compute) is **wired**. It is outside free + inactive, and macOS can neither compress nor page it out.
- The remaining ~0.2 to 0.3 GiB (process heap) and any prompt cache are ordinary anonymous memory.
- With mmap on, the weight pages are file-backed but wired. With mmap off they are anonymous and wired. They are outside "available" either way.
- This matches `host-snapshot.js`'s premise that a resident model is already outside `available`.

**What "available" must cover before load:**
- macOS has to find ~10.4 GiB of physical pages, then keep enough for everything else.
- Pages it can take **without pressure**: free, speculative, purgeable, and clean file-backed pages (active or inactive). Ollama's own darwin "free" formula approximates exactly this set.
- Pages it can take **only with pressure**: dirty anonymous pages, by compressing them and then swapping.
- free + inactive is the **frozen admission metric** of the plan, not a claim that it is the universally correct macOS accounting. Against the reclaimable set above, it is **pessimistic** about active file-backed pages, which are reclaimable but not counted. It is **optimistic** about inactive anonymous pages, which are counted but must be compressed.
- On the owner's numbers the two formulas nearly agree: free + inactive ≈ 8.1 GiB; free + file-backed ≈ 8.3 GiB plus purgeable.
- To load without compressing application memory, "available" needs to be at least the wired increment (~10.4 GiB). To leave the system a working margin (file cache for QB/node/git, the compressor, the QB process, transient prompt-cache growth), it needs **~11.5 to 12.5 GiB**. [inference]

## 4. Would ~8.1 GiB or ~10.4 GiB fit without pressure escalation?

Rough host budget from the owner's figures, 18 GiB total [owner]:
- wired 2.7, compressor 1.8, free 4.5, inactive 3.6;
- file-backed 3.8 (spread across active and inactive);
- so resident anonymous memory is ≈ 18 − 4.5 − 3.8 − 2.7 − 1.8 ≈ **5.2 GiB**, of which VS Code is ~2.3.

After load, the wired total becomes ~2.7 + ~10.1 ≈ **12.8 GiB**. That leaves ~**5.2 GiB** for all apps, the compressor and the file cache.

| Host state | "available" | Reclaimable without pressure (≈ free + file-backed) | Shortfall vs ~10.4 GiB | Expected outcome [inference] |
|---|---|---|---|---|
| A: VS Code open, Docker and Brave closed | ~8.1 GiB | ~8.3 GiB | **~2.1 GiB**, plus a working file cache | macOS must compress or swap ~2 to 3 GiB of the 5.2 GiB anonymous memory, and the file cache is driven near zero (QB itself reads files and spawns node). **Pressure level 2 (warn) and swap growth > 256 MiB are expected.** |
| B: VS Code also closed | ~10.4 GiB | ~10.6 GiB | **~0 ± 0.7 GiB** | It loads, but with no margin. Brief compression during load is plausible, and later prompt-cache growth makes warn and swap likely in later items. |
| C: fresh boot, Terminal.app only, no login items (not measured) | probably ~11 to 12.5 GiB | similar | margin ~0.6 to 2 GiB | A positive estimated margin, smaller if the prompt cache grows. Whether this state reaches 13.0 GiB is unknown. It can be measured read-only (§5a). |

The uncertainty is about ±0.5 GiB on the footprint (FA state, real compute and process sizes) and ±1 GiB on how much of "inactive" is clean file cache. No probability of a clean run is given: no experiment or statistical model supports one. Flash attention (on or off), actual Metal residency and layer placement, process overhead and prompt-cache growth all remain **runtime uncertainties** that only an authorized model load can settle.

## 5. Options for the senior

**(a) Keep the gate at 13.0 GiB.**
- With apps open, P-Mac is **unsuitable**: state A (8.1) and state B (10.4) are both `resource_blocked` at item 1, and the profile stays incomplete. This is the safe outcome and is never a model failure.
- Whether *any* P-Mac state reaches 13.0 GiB can be checked **without a model**: after a fresh boot with nothing open, the owner runs the read-only `node bench/kan106-eval-v2/host-snapshot.js --no-ollama`, which reads only OS counters.
- My expectation is that 13.0 is marginal even then, because the base wired memory of 2 to 2.7 GiB plus WindowServer and daemons leaves ~11 to 12.5 GiB.

**(b) Launch procedure only (no plan change).**
- Steps: reboot; disable login items; do not open VS Code, Brave or Docker Desktop; run from Terminal.app; optionally `sudo purge` immediately before the gate.
- **What `purge` does:** "force disk cache to be purged (flushed and emptied) … It does not affect anonymous memory that has been allocated through malloc, vm_allocate, etc." (`man 8 purge`, macOS) [source].
  - It flushes the unified buffer cache, so clean file-backed pages become **free**.
  - Inactive file pages move from inactive to free: **no change** to free + inactive.
  - Active file pages and speculative pages move to free: free + inactive **rises** by that amount.
  - Wired, compressed and anonymous memory (VS Code, Brave, the compressor) are untouched.
  - Expected gain on the formula: **~0 to 1.5 GiB** (bounded by the active file-backed share of the ~3.8 GiB file cache). It is transient, because the cache refills as QB, node and git read files.
- **Caveat:** purge mainly makes the frozen formula less pessimistic. It does not create memory that macOS could not already reclaim without pressure. It also empties the cache of the 8.4 GB model file, which adds only a few seconds of SSD read to item 1's cold load (charged to Q4).
- Running from Terminal.app instead of VS Code removes ~2.3 GiB of anonymous memory, which is the one real gain here.
- Combined estimate: state B or C, about **10.4 to 12.5 GiB**, probably still **below 13.0**. So (b) alone most likely does not admit P-Mac under the current gate.

**(c) Bounded revision (NOT approved; senior 10967 chose (b) with the unchanged 13.0 GiB gate).**
- **`cold_runtime_bytes`: keep 11811160064 (11.0 GiB)**, already a documented estimate (weights + KV, plan §4 / `cold_runtime_estimate`), not measured; this analysis adds a finer estimate:
  - weights 8982142976 B (GGUF tensor table) + f16 KV 1610612736 B;
  - plus Metal compute ~0.3 GiB with FA on (~0.95 GiB if FA is off) plus process ~0.25 GiB;
  - = ~10.4 GiB central, 11.2 GiB worst case;
  - so 11.0 GiB is a fair upper bound for the FA-on path.
  - Lowering it below ~10.5 GiB is **not** supported without a measurement.
- **`reserve_bytes`: 2 GiB → 1 GiB (1073741824)** is defensible *only if* the prompt-cache growth term is removed (`LLAMA_ARG_CACHE_RAM=0` on the server for the window, recorded like `OLLAMA_KEEP_ALIVE`). The per-item pressure (≤ 1 cold, ≤ 2 warm) and swap-growth (≤ 256 MiB) checks stay as the backstop.
- **New cold requirement: 12884901888 B (12.0 GiB).** It is reachable only in a fresh-boot, Terminal-only state C. It still refuses states A and B.
- **Not defensible:** any revision admitting state A (8.1 GiB) needs cold + reserve ≤ 8.1 GiB. That is 2.3 GiB below the weights + KV alone. Admitting state B (10.4 GiB) needs a reserve of about 0 on top of the central estimate. I do not recommend either.
- **Changing the darwin "available" definition** to Ollama's own (free + purgeable + file-backed) would be more faithful to what macOS can reclaim without pressure. On the owner's figures it gives about the same number (~8.3 vs 8.1 GiB), so it does not change the outcome. It would be a harness code change and is not proposed here.
- **Evidence that needs an authorized model load** (none of it is obtainable offline):
  1. The llama-server startup log lines: Metal model buffer, KV buffer, compute buffer, whether flash attention resolved on or off, and load mode (mmap or none).
  2. `/api/ps` `size` and `size_vram` after load.
  3. The vm_stat wired delta from before to after load.
  4. The prompt-cache size after a few calls, if the cache is left on.
  - These would turn `cold_runtime_status` from "not measured" into a measured value. One authorized load-only probe would supply items 1 to 3.
  - Alternatively, the existing harness already snapshots the host before item 2 (the warm gate), so an admitted batch would record the wired delta as a by-product.
  - Without that, the numbers above stay estimates with about ±0.5 GiB uncertainty.

**(d) Excluded (frozen):**
- A smaller `num_ctx` (for example 4096, which would save ~0.75 GiB of KV) is not allowed.
- For the same reason I do not propose `OLLAMA_KV_CACHE_TYPE=q8_0` (which would halve the KV to 0.75 GiB), because it changes the evaluated runtime numerics.

## 6. Method notes and redactions
- **GGUF:** header parsed read-only with a standalone Python script (`python3 -I`), stopping at the end of the tensor table. No tensor bytes were read and no Ollama process was touched.
- **Metal properties:** read with a 6-line Swift script (`MTLCreateSystemDefaultDevice()` properties only; no buffers or kernels).
- **sysctl:** `hw.memsize` 19327352832, `hw.pagesize` 16384, `iogpu.wired_limit_mb` 0.
- **Owner figures:** the vm_stat figures in §4 are the owner's from KAN-106, not this session's readings. A live vm_stat taken during this research reflects a different moment and is not used.
- **Pinned sources:** Ollama `v0.40.16` = `d63b702609c4300a2ca07be2bdb0adb9834725e5`; llama.cpp `b12177` = `6c01da6278ab6c69ed67d9124806b50d2b299ba7`; both fetched via the GitHub API.
- **Redactions:** home paths are shown as `~`. No personal data is included.
