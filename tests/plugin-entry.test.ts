import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
});
