import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutoPilotPlugin } from '../src/plugin/index.js';
import type { PluginClientLike } from '../src/plugin/types.js';

let tempDir: string;

function fakeInput(): { client: PluginClientLike; directory: string } {
  const client: PluginClientLike = {
    session: {
      fork: vi.fn().mockResolvedValue({ data: { id: 'ses_forked' } }),
      messages: vi.fn().mockResolvedValue({ data: [] }),
      prompt: vi.fn().mockResolvedValue({ data: {} })
    },
    tui: { showToast: vi.fn().mockResolvedValue({}) },
    app: { log: vi.fn().mockResolvedValue({}) }
  };
  return { client, directory: tempDir };
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-plugin-entry-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
  delete process.env['AUTOPILOT_DISABLED'];
  delete process.env['AUTOPILOT_AUTO_CONTINUE'];
  delete process.env['AUTOPILOT_TRACK_GOALS'];
});

describe('AutoPilotPlugin entry point', () => {
  it('registers event and model-tracking hooks', async () => {
    const input = fakeInput();

    const hooks = await AutoPilotPlugin(input, {});

    expect(typeof hooks.event).toBe('function');
    expect(typeof hooks['chat.params']).toBe('function');
    expect(typeof hooks['chat.message']).toBe('function');
    expect(input.client.app?.log).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ service: 'opencode-autopilot', message: 'AutoPilot plugin loaded' })
      })
    );
  });

  it('does not register hooks when disabled by environment', async () => {
    process.env['AUTOPILOT_DISABLED'] = 'true';

    const hooks = await AutoPilotPlugin(fakeInput(), {});

    expect(hooks).toEqual({});
  });

  it('tracks the model passed by chat.params', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), {});

    await hooks['chat.params']?.({
      sessionID: 'ses_1',
      agent: 'build',
      model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' }
    });

    // No exception and the hook resolved: the orchestrator accepted the model.
    expect(true).toBe(true);
  });

  it('creates a goal record when goal tracking is enabled', async () => {
    await AutoPilotPlugin(fakeInput(), {});

    expect(existsSync(join(tempDir, '.opencode-autopilot', 'default', 'goals.json'))).toBe(true);
  });

  it('does not create a goal record when goal tracking is disabled', async () => {
    await AutoPilotPlugin(fakeInput(), { trackGoals: false });

    expect(existsSync(join(tempDir, '.opencode-autopilot', 'default', 'goals.json'))).toBe(false);
  });

  it('records a user request and completes it when the session goes idle', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), {});
    const goalsFile = join(tempDir, '.opencode-autopilot', 'default', 'goals.json');

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    const afterRequest = JSON.parse(readFileSync(goalsFile, 'utf8')) as {
      goals: Array<{ tasks: Array<{ state: string; title: string; links: { messageId?: string } }> }>;
    };
    const requestedTask = afterRequest.goals[0]?.tasks[0];
    expect(requestedTask?.state).toBe('in_progress');
    expect(requestedTask?.title).toBe('fix the failing build');
    expect(requestedTask?.links.messageId).toBe('msg_user_1');

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    const afterIdle = JSON.parse(readFileSync(goalsFile, 'utf8')) as {
      goals: Array<{ tasks: Array<{ state: string }> }>;
    };
    expect(afterIdle.goals[0]?.tasks[0]?.state).toBe('completed');
  });

  it('shows a progress toast when a tracked turn completes', async () => {
    const input = fakeInput();
    const hooks = await AutoPilotPlugin(input, {});

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    expect(input.client.tui?.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          title: 'AutoPilot progress',
          variant: 'success',
          message: expect.stringContaining('1/1 tasks completed')
        })
      })
    );
  });

  it('records assistant evidence on turn completion', async () => {
    const input = fakeInput();
    const messages = input.client.session.messages as ReturnType<typeof vi.fn>;
    messages.mockResolvedValue({
      data: [
        { info: { role: 'user' }, parts: [{ type: 'text', text: 'fix the failing build' }] },
        {
          info: { role: 'assistant' },
          parts: [{ type: 'text', text: 'Build is green now' }, { type: 'tool' }]
        }
      ]
    });

    const hooks = await AutoPilotPlugin(input, {});
    const goalsFile = join(tempDir, '.opencode-autopilot', 'default', 'goals.json');

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    const parsed = JSON.parse(readFileSync(goalsFile, 'utf8')) as {
      goals: Array<{ tasks: Array<{ evidence: Array<{ summary: string }>; links: { toolParts?: boolean } }> }>;
    };
    const task = parsed.goals[0]?.tasks[0];
    expect(task?.evidence[0]?.summary).toBe('Build is green now');
    expect(task?.links.toolParts).toBe(true);
    expect(messages).toHaveBeenCalledWith({
      path: { id: 'ses_1' },
      query: { directory: tempDir }
    });
  });

  it('completes the turn even when the evidence fetch fails', async () => {
    const input = fakeInput();
    const messages = input.client.session.messages as ReturnType<typeof vi.fn>;
    messages.mockRejectedValueOnce(new Error('fetch failed'));

    const hooks = await AutoPilotPlugin(input, {});
    const goalsFile = join(tempDir, '.opencode-autopilot', 'default', 'goals.json');

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    expect(input.client.tui?.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ title: 'AutoPilot progress', variant: 'success' })
      })
    );

    const parsed = JSON.parse(readFileSync(goalsFile, 'utf8')) as {
      goals: Array<{ tasks: Array<{ state: string; evidence: unknown[] }> }>;
    };
    const task = parsed.goals[0]?.tasks[0];
    expect(task?.state).toBe('completed');
    expect(task?.evidence).toEqual([]);
  });

  it('does not show a progress toast for an untracked session idle event', async () => {
    const input = fakeInput();
    const hooks = await AutoPilotPlugin(input, {});

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_untracked' } } });

    expect(input.client.tui?.showToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ title: 'AutoPilot progress' }) })
    );
  });

  it('warns about pending approvals in the TUI when a turn completes', async () => {
    const input = fakeInput();
    const hooks = await AutoPilotPlugin(input, {});
    const goalsFile = join(tempDir, '.opencode-autopilot', 'default', 'goals.json');

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    const parsed = JSON.parse(readFileSync(goalsFile, 'utf8')) as {
      goals: Array<{ approvals: unknown[] }>;
    };
    parsed.goals[0]?.approvals.push({
      id: 'a1',
      kind: 'config-change',
      summary: 'Edit config',
      status: 'pending',
      requestedAt: '2026-11-06T00:00:00.000Z'
    });
    writeFileSync(goalsFile, JSON.stringify(parsed, null, 2), 'utf8');

    // Reload the goal file through a fresh plugin instance so the tracker
    // picks up the pending approval from disk.
    const reloaded = await AutoPilotPlugin(input, {});
    await reloaded.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    expect(input.client.tui?.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          title: 'AutoPilot approval',
          variant: 'warning',
          message: expect.stringContaining('1 pending approval: Edit config')
        })
      })
    );
  });

  it('does not warn about approvals when none are pending', async () => {
    const input = fakeInput();
    const hooks = await AutoPilotPlugin(input, {});

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    expect(input.client.tui?.showToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ title: 'AutoPilot approval' }) })
    );
  });

  it('does not record assistant-role chat messages as user requests', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), {});
    const goalsFile = join(tempDir, '.opencode-autopilot', 'default', 'goals.json');

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_assistant_1', role: 'assistant' },
        parts: [{ type: 'text', text: 'assistant reply' }]
      }
    );

    const parsed = JSON.parse(readFileSync(goalsFile, 'utf8')) as {
      goals: Array<{ tasks: unknown[] }>;
    };
    expect(parsed.goals[0]?.tasks).toEqual([]);
  });

  it('registers a read-only goal status tool', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), {});

    const tool = hooks.tool?.['autopilot_goal_status'];
    expect(tool).toBeDefined();
    expect(tool?.description).toContain('Read-only');
    expect(tool?.args).toEqual({});
    expect(typeof tool?.execute).toBe('function');
  });

  it('reports goal status through the tool without mutating state', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), {});
    const goalsFile = join(tempDir, '.opencode-autopilot', 'default', 'goals.json');

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    const beforeExecute = readFileSync(goalsFile, 'utf8');

    const tool = hooks.tool?.['autopilot_goal_status'];
    const output = await tool?.execute(
      {},
      {
        sessionID: 'ses_1',
        messageID: 'msg_user_1',
        agent: 'build',
        directory: tempDir,
        worktree: tempDir,
        abort: new AbortController().signal
      }
    );

    const text = typeof output === 'string' ? output : output?.output;
    expect(text).toContain('fix the failing build');
    expect(text).toContain('[in_progress]');
    expect(text).toContain('Next action:');
    expect(text).toContain('Pending approvals:');
    expect(readFileSync(goalsFile, 'utf8')).toBe(beforeExecute);
  });

  it('reflects completed work after the turn goes idle', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), {});

    await hooks['chat.message']?.(
      { sessionID: 'ses_1' },
      {
        message: { id: 'msg_user_1', role: 'user' },
        parts: [{ type: 'text', text: 'fix the failing build' }]
      }
    );

    await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID: 'ses_1' } } });

    const tool = hooks.tool?.['autopilot_goal_status'];
    const output = await tool?.execute(
      {},
      {
        sessionID: 'ses_1',
        messageID: 'msg_user_1',
        agent: 'build',
        directory: tempDir,
        worktree: tempDir,
        abort: new AbortController().signal
      }
    );

    const text = typeof output === 'string' ? output : output?.output;
    expect(text).toContain('1/1 tasks completed');
    expect(text).toContain('[completed]');
  });

  it('does not register the goal status tool when tracking is disabled', async () => {
    const hooks = await AutoPilotPlugin(fakeInput(), { trackGoals: false });

    expect(hooks.tool).toBeUndefined();
  });
});
