(() => {
  const NAME_KEY = 'shoptest_reviewer_name';

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function syncReviewerNames() {
    const saved = localStorage.getItem(NAME_KEY) || 'owner';
    document.querySelectorAll('.reviewer-name-input').forEach((input) => {
      if (!input.dataset.touched) {
        input.value = saved;
      }
      input.addEventListener('input', () => {
        input.dataset.touched = '1';
        const val = input.value.trim();
        if (val) localStorage.setItem(NAME_KEY, val);
      });
    });
  }

  function initPatternCounter() {
    const pill = document.getElementById('pattern-count-pill');
    const boxes = document.querySelectorAll('.pattern-checkbox');
    if (!pill || !boxes.length) return;
    const update = () => {
      const checked = Array.from(boxes).filter((b) => b.checked).length;
      pill.textContent = `Selected: ${checked} (pick 3–4)`;
      pill.className = `badge mono ${checked >= 3 && checked <= 4 ? 'badge-signal' : 'badge-amber'}`;
    };
    boxes.forEach((b) => b.addEventListener('change', update));
    update();
  }

  function initGoliveControls() {
    const form = document.querySelector('[data-gate-form="golive"]');
    if (!form) return;

    const recalc = () => {
      const activeArms = [{ id: 'control', active: true }];
      form.querySelectorAll('.golive-var-check').forEach((cb) => {
        activeArms.push({ id: cb.value, active: cb.checked });
      });

      let total = 0;
      const weights = {};
      for (const arm of activeArms) {
        const input = form.querySelector(`.split-weight-input[data-arm="${CSS.escape(arm.id)}"]`);
        const w = arm.active && input ? Math.max(0, Number(input.value) || 0) : 0;
        weights[arm.id] = w;
        total += w;
        if (input && arm.id !== 'control') {
          input.disabled = !arm.active;
        }
      }

      for (const arm of activeArms) {
        const shareEl = form.querySelector(`.split-share[data-share-for="${CSS.escape(arm.id)}"]`);
        if (!shareEl) continue;
        if (!arm.active) {
          shareEl.textContent = '0%';
          shareEl.classList.add('muted');
        } else {
          shareEl.classList.remove('muted');
          shareEl.textContent = total > 0 ? `${Math.round((weights[arm.id] / total) * 100)}%` : '0%';
        }
      }
    };

    form.querySelectorAll('.golive-var-check, .split-weight-input').forEach((el) => {
      el.addEventListener('change', recalc);
      el.addEventListener('input', recalc);
    });
    recalc();
  }

  function initWinnerControls() {
    const box = document.getElementById('winner-results-box');
    const btn = document.getElementById('refresh-results-btn');
    if (!box || !btn) return;
    const runId = box.dataset.runId;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Refreshing…';
      try {
        const selected = box.querySelector('input[name="items"]:checked')?.value;
        const res = await fetch(`/runs/${encodeURIComponent(runId)}/winner-results`);
        if (res.ok) {
          box.innerHTML = await res.text();
          if (selected) {
            const radio = box.querySelector(`input[name="items"][value="${CSS.escape(selected)}"]`);
            if (radio) radio.checked = true;
          }
          initWinnerControls();
        }
      } finally {
        const newBtn = document.getElementById('refresh-results-btn');
        if (newBtn) {
          newBtn.disabled = false;
          newBtn.textContent = 'Refresh results';
        }
      }
    });
  }

  function initGateHelpers() {
    syncReviewerNames();
    initPatternCounter();
    initGoliveControls();
    initWinnerControls();
  }

  function initArtifactModal() {
    const dialog = document.getElementById('artifact-modal');
    const titleEl = document.getElementById('artifact-modal-title');
    const bodyEl = document.getElementById('artifact-modal-body');
    const rawEl = document.getElementById('artifact-modal-raw');
    const closeBtn = document.getElementById('artifact-modal-close');
    const filesSlot = document.getElementById('files-slot');
    if (!dialog || !filesSlot) return;

    closeBtn?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });

    filesSlot.addEventListener('click', async (e) => {
      const link = e.target.closest('a.file-link');
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute('href');
      const relPath = link.dataset.filePath || 'artifact';
      const ext = (link.dataset.fileExt || '').toLowerCase();

      titleEl.textContent = relPath;
      rawEl.setAttribute('href', href);

      if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) {
        bodyEl.innerHTML = `<img src="${esc(href)}" alt="${esc(relPath)}">`;
        dialog.showModal();
        return;
      }

      bodyEl.innerHTML = '<p class="muted">Loading…</p>';
      dialog.showModal();
      try {
        const res = await fetch(href);
        const text = await res.text();
        let display = text;
        if (ext === '.json') {
          try {
            display = JSON.stringify(JSON.parse(text), null, 2);
          } catch {}
        }
        bodyEl.innerHTML = `<pre class="code-block mono">${esc(display)}</pre>`;
      } catch (err) {
        bodyEl.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    });
  }

  function statusBadgeInfo(state) {
    if (state.status === 'waiting' && state.pendingGate) {
      return { text: `Waiting: ${state.pendingGate}`, cls: 'badge badge-amber' };
    }
    if (state.status === 'running') {
      return { text: `Running (pid ${state.runner?.pid || '?'})`, cls: 'badge badge-signal' };
    }
    if (state.status === 'done') return { text: 'Done', cls: 'badge badge-done' };
    if (state.status === 'stopped') return { text: 'Stopped', cls: 'badge badge-crimson' };
    if (state.status === 'error') return { text: 'Error', cls: 'badge badge-crimson' };
    return { text: 'Idle', cls: 'badge badge-neutral' };
  }

  function initRunPolling() {
    const init = window.__RUN_INIT__;
    if (!init) return;

    let currentLogCount = init.logCount;
    let currentGate = init.pendingGate || '';
    let currentGateSlotState = currentGate || (document.querySelector('#gate-slot .gate-advancing') ? '__advancing__' : '');
    let currentFilesCount = init.filesCount;
    let currentApprovalsJson = '';
    let timer = null;

    const poll = async () => {
      try {
        const res = await fetch(`/api/runs/${encodeURIComponent(init.runId)}/state`, { cache: 'no-store' });
        if (!res.ok) return;
        const s = await res.json();

        // Update status badge
        const badge = document.getElementById('run-status-badge');
        if (badge) {
          const info = statusBadgeInfo(s);
          badge.textContent = info.text;
          badge.className = info.cls;
        }

        // Update resume button visibility
        const resumeForm = document.getElementById('resume-form');
        if (resumeForm) {
          const canResume = !s.runner?.running && s.status !== 'done' && s.status !== 'stopped';
          resumeForm.style.display = canResume ? '' : 'none';
        }

        // Update stepper
        const stepperEl = document.getElementById('run-stepper');
        if (stepperEl && s.stepperHtml) {
          stepperEl.innerHTML = s.stepperHtml;
        }

        // Append new timeline entries without disturbing open <details>
        if (s.logCount > currentLogCount) {
          const tlRes = await fetch(
            `/runs/${encodeURIComponent(init.runId)}/timeline?since=${currentLogCount}`,
            { cache: 'no-store' },
          );
          if (tlRes.ok) {
            const html = await tlRes.text();
            const tl = document.getElementById('run-timeline');
            if (tl && html.trim()) {
              const empty = tl.querySelector('.tl-empty');
              if (empty) empty.remove();
              tl.insertAdjacentHTML('beforeend', html);
            }
            currentLogCount = s.logCount;
            const logBadge = document.getElementById('log-count-badge');
            if (logBadge) logBadge.textContent = `${currentLogCount} entries`;
          }
        }

        // Update approvals summary bar
        const approvalsKey = JSON.stringify(s.approvals || {});
        if (approvalsKey !== currentApprovalsJson) {
          currentApprovalsJson = approvalsKey;
          const sumEl = document.getElementById('approvals-summary');
          if (sumEl && s.approvalsSummaryHtml !== undefined) {
            sumEl.innerHTML = s.approvalsSummaryHtml;
            sumEl.style.display = s.approvalsSummaryHtml ? '' : 'none';
          }
        }

        // Update gate slot only when gate state changes
        const nextSlotState = s.pendingGate || (s.advancing ? '__advancing__' : '');
        if (nextSlotState !== currentGateSlotState) {
          currentGateSlotState = nextSlotState;
          const gateRes = await fetch(`/runs/${encodeURIComponent(init.runId)}/gate`, { cache: 'no-store' });
          if (gateRes.ok) {
            const gateSlot = document.getElementById('gate-slot');
            if (gateSlot) {
              gateSlot.innerHTML = await gateRes.text();
              initGateHelpers();
            }
          }
        }

        // Update files panel if file count changed
        if (s.filesCount !== currentFilesCount) {
          currentFilesCount = s.filesCount;
          const filesRes = await fetch(`/runs/${encodeURIComponent(init.runId)}/files-panel`, { cache: 'no-store' });
          if (filesRes.ok) {
            const filesSlot = document.getElementById('files-slot');
            if (filesSlot) filesSlot.innerHTML = await filesRes.text();
            const fb = document.getElementById('files-count-badge');
            if (fb) fb.textContent = `${currentFilesCount} files`;
          }
        }

        if (s.status === 'done' || s.status === 'stopped') {
          clearInterval(timer);
          timer = null;
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    timer = setInterval(poll, 1500);
  }

  document.addEventListener('DOMContentLoaded', () => {
    initGateHelpers();
    initArtifactModal();
    initRunPolling();
  });
})();
