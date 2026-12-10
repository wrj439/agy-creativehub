---
name: google-colab
description: >-
  Execute Python code, model fine-tuning, benchmarks, and cloud GPU/TPU workloads on Google Colab Pro+
  using the user's paid Google AI Ultra compute units via Supergravity's `colab_run_code`,
  `colab_list_sessions`, and `colab_disconnect_all` MCP tools or `supergravity colab` CLI.
  Use when cloud GPU/TPU acceleration is needed without exhausting local VRAM.
---

# Google Colab Pro+ Workflow

Run Python workloads on Google Colab Pro+ via the unified `supergravity` MCP server (`colab-mcp` + isolated headless Chrome CDP).

## 1. Execute Code

Call `colab_run_code(code=..., timeout_seconds=60, keep_alive=False)` or run:

```bash
supergravity colab run --code "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu')"
supergravity colab run --file ./train.py --timeout 300
```

- By default `keep_alive=False`, which automatically terminates temporary scratchpad runtimes upon exit.
- Pass `keep_alive=True` only when running multi-step stateful notebook sessions.

## 2. Mandatory Compute Unit Hygiene

Colab Pro+ enables up to 24-hour background execution: closing a browser tab does **not** release cloud GPU units. Whenever a Colab task finishes or you want to audit active backends, call:

- `colab_list_sessions()` — inspect active backend runtimes.
- `colab_disconnect_all()` — terminate every active session and verify `active_count_after == 0`.

CLI equivalents:

```bash
supergravity colab sessions
supergravity colab disconnect-all
```

## 3. Prerequisites & Recovery

- Requires `colab-mcp` (`uv tool install git+https://github.com/googlecolab/colab-mcp.git` or `supergravity install --install-extras`).
- Automatically grants `local-network-access` / `loopback-network` for Colab origins over Playwright/CDP during headless runs (required on Chrome 142+).
- If `status == "auth_required"`, ask the user to run `supergravity login` once.
