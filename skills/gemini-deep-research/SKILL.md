---
name: gemini-deep-research
description: >-
  Run long-form web research reports on Gemini Web Deep Research (gemini.google.com) using the user's
  paid Google AI Ultra subscription quota and export the resulting Markdown report locally via
  `gemini_deep_research` MCP tool or `supergravity research` CLI. Use when a task benefits from
  comprehensive multi-source web synthesis without paying per-call Deep Research API fees.
---

# Gemini Web Deep Research Workflow

Offload broad, multi-source web investigation to Gemini's web Deep Research mode and save the structured Markdown output into your workspace or `~/.supergravity/outputs/`.

## 1. Check Readiness

```bash
supergravity research status
supergravity research inspect
```

Or call `supergravity_inspect_ui(target="gemini_research")` over MCP.

## 2. Dry-Run First, Then Run Live Research

`gemini_deep_research` defaults to **`submit=False`** (switches to Deep Research mode and populates the prompt without sending):

```bash
# Dry-run preparation (zero quota spent)
supergravity research run --query "Compare WebGPU inference engines for browser-side LLMs in 2026"

# Submit (supports multiline --query-file), auto-approve the plan, and export Markdown locally
supergravity research run --query-file ./prompt.txt --submit --timeout 1800 --out ./research_report.md

# Resume and collect an already-running or completed Gemini Deep Research chat URL
supergravity research run --resume-url "https://gemini.google.com/app/<chat-id>" --submit --out ./research_report.md
```

MCP tool signature:
`gemini_deep_research(query="", submit=False, auto_start=True, output_path="", timeout_seconds=1800, resume_url="")`

## 3. When to Pick Gemini Deep Research vs NotebookLM

- **Gemini Web Deep Research**: Best for open-web landscape surveys, competitive analysis, and technical literature syntheses where you want one exhaustive Markdown report.
- **NotebookLM Ultra**: Best when grounding answers strictly in your own PDFs/docs/YouTube links or generating Audio/Video Overviews, Slide Decks, and Mind Maps.
