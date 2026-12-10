import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandTilde, getDataRoot } from './settings-store.mjs';

export function getQuotaLedgerPath(overridePath) {
  if (overridePath) return path.resolve(expandTilde(overridePath));
  if (process.env.AGY_ULTRA_QUOTA_PATH) {
    return path.resolve(expandTilde(process.env.AGY_ULTRA_QUOTA_PATH));
  }
  return path.join(getDataRoot(), 'quota-ledger.json');
}

function todayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function monthKey(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

function defaultLedger() {
  const day = todayKey();
  const month = monthKey();
  return {
    day,
    month,
    jules: {
      dailyLimit: 300,
      maxConcurrent: 60,
      tasksCreatedToday: 0,
      activeSessions: [],
    },
    colab: {
      monthlyComputeUnitsBudget: 1500,
      usedComputeUnitsThisMonth: 0,
      sessionsLogged: 0,
    },
    flow: {
      monthlyVideoCreditsBudget: 10000,
      dailyRefreshBudget: 50,
      usedVideoCreditsThisMonth: 0,
      usedDailyRefreshToday: 0,
      veoLiteClipsToday: 0,
      veoFastClipsThisMonth: 0,
      monthlyMusicCreditsBudget: 30000,
      usedMusicCreditsThisMonth: 0,
      musicTracksThisMonth: 0,
    },
    history: [],
  };
}

export function loadQuotaLedger(overridePath) {
  const filePath = getQuotaLedgerPath(overridePath);
  const base = defaultLedger();
  let stored = null;
  try {
    if (fs.existsSync(filePath)) {
      stored = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {}
  if (!stored || typeof stored !== 'object') {
    return { path: filePath, ledger: base };
  }
  const day = todayKey();
  const month = monthKey();
  const ledger = {
    ...base,
    ...stored,
    jules: { ...base.jules, ...(stored.jules || {}) },
    colab: { ...base.colab, ...(stored.colab || {}) },
    flow: { ...base.flow, ...(stored.flow || {}) },
    history: Array.isArray(stored.history) ? stored.history.slice(-100) : [],
  };
  if (ledger.day !== day) {
    ledger.day = day;
    ledger.jules.tasksCreatedToday = 0;
    ledger.flow.usedDailyRefreshToday = 0;
    ledger.flow.veoLiteClipsToday = 0;
  }
  if (ledger.month !== month) {
    ledger.month = month;
    ledger.colab.usedComputeUnitsThisMonth = 0;
    ledger.flow.usedVideoCreditsThisMonth = 0;
    ledger.flow.veoFastClipsThisMonth = 0;
    ledger.flow.usedMusicCreditsThisMonth = 0;
    ledger.flow.musicTracksThisMonth = 0;
  }
  return { path: filePath, ledger };
}

export function saveQuotaLedger(ledger, overridePath) {
  const filePath = getQuotaLedgerPath(overridePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  return filePath;
}

export function recordQuotaEvent(event, overridePath) {
  const { path: filePath, ledger } = loadQuotaLedger(overridePath);
  const { service, amount = 0, model = '', note = '', sessionId = '' } = event || {};
  if (service === 'jules') {
    const count = Math.max(1, Number(amount) || 1);
    ledger.jules.tasksCreatedToday += count;
    if (sessionId && !ledger.jules.activeSessions.includes(sessionId)) {
      ledger.jules.activeSessions = [...ledger.jules.activeSessions, sessionId].slice(-60);
    }
  } else if (service === 'colab') {
    ledger.colab.usedComputeUnitsThisMonth += Math.max(0, Number(amount) || 0);
    ledger.colab.sessionsLogged += 1;
  } else if (service === 'flow_video') {
    const cost = Math.max(0, Number(amount) || 0);
    if (model === 'veo-lite') {
      ledger.flow.veoLiteClipsToday += 1;
    } else {
      if (model === 'veo-fast') ledger.flow.veoFastClipsThisMonth += 1;
      const dailyRem = Math.max(0, ledger.flow.dailyRefreshBudget - ledger.flow.usedDailyRefreshToday);
      const fromDaily = Math.min(dailyRem, cost);
      ledger.flow.usedDailyRefreshToday += fromDaily;
      ledger.flow.usedVideoCreditsThisMonth += cost - fromDaily;
    }
  } else if (service === 'flow_music') {
    const cost = Math.max(0, Number(amount) || 0);
    ledger.flow.usedMusicCreditsThisMonth += cost;
    ledger.flow.musicTracksThisMonth += 1;
  }
  ledger.history.push({
    at: new Date().toISOString(),
    service: String(service || 'unknown'),
    model: String(model || ''),
    amount: Number(amount) || 0,
    note: String(note || '').slice(0, 120),
  });
  ledger.history = ledger.history.slice(-100);
  saveQuotaLedger(ledger, filePath);
  return { path: filePath, ledger };
}
