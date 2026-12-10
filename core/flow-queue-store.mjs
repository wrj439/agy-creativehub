import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandTilde, getDataRoot, getDefaultPicRoot } from './settings-store.mjs';

export function getFlowQueuePath(overridePath) {
  if (overridePath) return path.resolve(expandTilde(overridePath));
  if (process.env.AGY_FLOW_QUEUE_PATH) {
    return path.resolve(expandTilde(process.env.AGY_FLOW_QUEUE_PATH));
  }
  return path.join(getDataRoot(), 'flow-queue.json');
}

export function loadFlowQueue(overridePath) {
  const filePath = getFlowQueuePath(overridePath);
  let items = [];
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed?.items)) items = parsed.items;
    }
  } catch {}
  return { path: filePath, items };
}

export function saveFlowQueue(items, overridePath) {
  const filePath = getFlowQueuePath(overridePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ updatedAt: new Date().toISOString(), items }, null, 2) + '\n', 'utf8');
  return filePath;
}

export function addFlowVideoJob(input, overridePath) {
  const { path: fp, items } = loadFlowQueue(overridePath);
  const scenes = Array.isArray(input?.scenes) && input.scenes.length > 0
    ? input.scenes.map((sc, idx) => ({
        index: idx + 1,
        mode: sc.mode || (sc.firstFramePath || sc.lastFramePath ? 'frames_to_video' : 'text_to_video'),
        prompt: String(sc.prompt || '').trim(),
        firstFramePath: String(sc.firstFramePath || '').trim(),
        lastFramePath: String(sc.lastFramePath || '').trim(),
        extendFromScene: sc.extendFromScene ?? null,
      }))
    : [
        {
          index: 1,
          mode: input?.firstFramePath || input?.lastFramePath ? 'frames_to_video' : 'text_to_video',
          prompt: String(input?.prompt || '').trim(),
          firstFramePath: String(input?.firstFramePath || '').trim(),
          lastFramePath: String(input?.lastFramePath || '').trim(),
          extendFromScene: null,
        },
      ];

  const valid = scenes.some((s) => s.prompt.length > 0);
  if (!valid) throw new Error('At least one scene must have a non-empty prompt');

  const job = {
    id: `fv_${crypto.randomBytes(4).toString('hex')}`,
    type: 'flow_video',
    title: String(input?.title || scenes[0].prompt.slice(0, 36) || 'Flow Video Job'),
    model: String(input?.model || 'veo-fast'),
    aspectRatio: String(input?.aspectRatio || '16:9'),
    outputDir: String(input?.outputDir || path.join(getDefaultPicRoot(), 'gemini')),
    scenes,
    status: 'queued',
    outputFiles: [],
    notes: String(input?.notes || ''),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const next = [job, ...items].slice(0, 100);
  saveFlowQueue(next, fp);
  return { path: fp, job, items: next };
}

export function addFlowMusicJob(input, overridePath) {
  const { path: fp, items } = loadFlowQueue(overridePath);
  const prompt = String(input?.prompt || '').trim();
  if (!prompt) throw new Error('Music prompt must not be empty');
  const refinements = Array.isArray(input?.refinements)
    ? input.refinements.map((r) => String(r || '').trim()).filter(Boolean)
    : [];
  const job = {
    id: `fm_${crypto.randomBytes(4).toString('hex')}`,
    type: 'flow_music',
    title: String(input?.title || prompt.slice(0, 36) || 'Flow Music Job'),
    model: String(input?.model || 'flow-music'),
    prompt,
    lyrics: String(input?.lyrics || '').trim(),
    refinements,
    outputDir: String(input?.outputDir || path.join(getDefaultPicRoot(), 'gemini')),
    status: 'queued',
    outputFiles: [],
    notes: String(input?.notes || ''),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const next = [job, ...items].slice(0, 100);
  saveFlowQueue(next, fp);
  return { path: fp, job, items: next };
}

export function updateFlowJob(id, patch, overridePath) {
  const { path: fp, items } = loadFlowQueue(overridePath);
  const idx = items.findIndex((it) => it.id === id);
  if (idx === -1) throw new Error(`Flow job not found: ${id}`);
  const cur = items[idx];
  const updated = {
    ...cur,
    ...(patch?.status ? { status: String(patch.status) } : {}),
    ...(Array.isArray(patch?.outputFiles) ? { outputFiles: patch.outputFiles } : {}),
    ...(patch?.notes !== undefined ? { notes: String(patch.notes) } : {}),
    updatedAt: new Date().toISOString(),
  };
  items[idx] = updated;
  saveFlowQueue(items, fp);
  return { path: fp, job: updated, items };
}

export function deleteFlowJob(id, overridePath) {
  const { path: fp, items } = loadFlowQueue(overridePath);
  const next = items.filter((it) => it.id !== id);
  saveFlowQueue(next, fp);
  return { path: fp, removed: items.length - next.length, items: next };
}

export function buildBrowserExecutionPlan(job) {
  if (!job) throw new Error('job is required');
  if (job.type === 'flow_music') {
    return {
      jobId: job.id,
      targetUrl: 'https://flow.music.google',
      model: job.model,
      steps: [
        '1. Open https://flow.music.google in the built-in browser (ensure user is logged in).',
        `2. Enter music prompt: ${JSON.stringify(job.prompt)}`,
        ...(job.lyrics ? [`3. Paste lyrics into lyrics field: ${JSON.stringify(job.lyrics)}`] : []),
        ...(job.refinements?.length
          ? [`4. After initial generation, apply producer refinements in order: ${job.refinements.map((r, i) => `(${i + 1}) ${r}`).join('; ')}`]
          : []),
        `5. Download final audio (.mp3/.wav) and save into ${job.outputDir}`,
        `6. Call flow_queue_manage(action="update_status", id="${job.id}", status="done", outputFiles=[...])`,
      ],
    };
  }
  const sceneSteps = (job.scenes || []).map((sc, i) => {
    const parts = [`Scene ${i + 1} [${sc.mode}]`];
    if (sc.firstFramePath) parts.push(`FirstFrame=${sc.firstFramePath} (stage into browser_sandbox/uploads/)`);
    if (sc.lastFramePath) parts.push(`LastFrame=${sc.lastFramePath} (stage into browser_sandbox/uploads/)`);
    if (sc.mode === 'extend') parts.push(`Extend from previous scene`);
    parts.push(`Prompt=${JSON.stringify(sc.prompt)}`);
    return parts.join(' | ');
  });
  return {
    jobId: job.id,
    targetUrl: 'https://labs.google/fx/tools/flow',
    model: job.model,
    aspectRatio: job.aspectRatio,
    steps: [
      '1. Open https://labs.google/fx/tools/flow in the built-in browser (ensure user is logged in).',
      `2. Select model "${job.model}" and aspect ratio "${job.aspectRatio}".`,
      ...sceneSteps.map((s, idx) => `${idx + 3}. ${s}`),
      `N. If multiple scenes, chain them in Scene Builder and download final MP4(s) to ${job.outputDir}`,
      `N+1. Call flow_queue_manage(action="update_status", id="${job.id}", status="done", outputFiles=[...])`,
    ],
  };
}
