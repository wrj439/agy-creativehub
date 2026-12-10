---
name: notebooklm-ultra
description: >-
  Use NotebookLM Ultra (Gemini Notebook) as a citation-grounded knowledge base, Deep Research engine,
  and Studio generator (Audio Overview, Video Overview, Reports, Slide Decks, Mind Maps) via
  Supergravity's `notebooklm_*` MCP tools or `supergravity notebooklm` CLI (`nlm`). Use when analyzing
  uploaded documents, PDFs, URLs, or YouTube sources with strict grounding.
---

# NotebookLM Ultra Workflow

Supergravity bridges `notebooklm-mcp-cli` (`nlm`) into the unified MCP server so agents can query notebooks, ingest sources, trigger Deep Research, and download Studio artifacts.

## 1. Always Verify Auth First

Call `notebooklm_status()` (or `supergravity notebooklm check`).
Never invoke interactive `nlm login` unattended over MCP. If auth is missing or expired, ask the user to run `supergravity login`, which signs into Chrome and extracts NotebookLM cookies into encrypted OS keychain storage.

## 2. Core MCP Tools

- **Manage notebooks**: `notebooklm_list()`, `notebooklm_create(title=...)`
- **Ingest sources**: `notebooklm_add_source(notebook_id=..., url=... | file_path=... | text=..., wait=True)`
- **Grounded Q&A**: `notebooklm_query(notebook_id=..., question=...)`
- **Research**: `notebooklm_research_start(notebook_id=..., topic=..., mode="fast" | "deep")`
- **Studio artifacts**: `notebooklm_studio_status(notebook_id=...)`, `notebooklm_download(notebook_id=..., artifact_type=..., output_path=...)`
- **Advanced commands**: `notebooklm_run_cli(args=[...])` for any non-interactive `nlm` subcommand (interactive `login` is blocked safely).

## 3. Prerequisites

Requires `notebooklm-mcp-cli` (`uv tool install notebooklm-mcp-cli` or `supergravity install --install-extras`).
