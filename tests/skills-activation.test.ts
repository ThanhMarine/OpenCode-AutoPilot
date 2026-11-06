import { describe, it, expect } from 'vitest';
import {
  actionRequiresApproval,
  evaluateSkillActivation,
  SkillActivationManager
} from '../src/skills/index.js';

function makeManager(): SkillActivationManager {
  let counter = 0;
  return new SkillActivationManager({
    now: () => '2026-11-06T00:00:00.000Z',
    idFactory: () => `act_${++counter}`
  });
}

describe('actionRequiresApproval', () => {
  it('requires approval for high-impact actions only', () => {
    expect(actionRequiresApproval('activate')).toBe(false);
    expect(actionRequiresApproval('install')).toBe(true);
    expect(actionRequiresApproval('update')).toBe(true);
    expect(actionRequiresApproval('permission-expansion')).toBe(true);
    expect(actionRequiresApproval('external-execution')).toBe(true);
  });
});

describe('evaluateSkillActivation', () => {
  it('allows plain activation of a compatible, available skill', () => {
    const evaluation = evaluateSkillActivation({
      action: 'activate',
      compatibility: 'compatible',
      runtimeState: 'recognized'
    });

    expect(evaluation).toEqual({
      allowed: true,
      requiresApproval: false,
      reason: expect.stringContaining('does not require approval')
    });
  });

  it('refuses incompatible or unavailable skills', () => {
    expect(
      evaluateSkillActivation({ action: 'activate', compatibility: 'incompatible' }).allowed
    ).toBe(false);
    expect(
      evaluateSkillActivation({ action: 'activate', runtimeState: 'unavailable' }).allowed
    ).toBe(false);
  });

  it('refuses every high-impact action without explicit approval', () => {
    for (const action of [
      'install',
      'update',
      'permission-expansion',
      'external-execution'
    ] as const) {
      const evaluation = evaluateSkillActivation({ action, compatibility: 'compatible' });
      expect(evaluation.allowed, action).toBe(false);
      expect(evaluation.requiresApproval, action).toBe(true);
      expect(evaluation.reason).toContain('requires explicit approval');
    }
  });

  it('allows approved high-impact actions and explains why', () => {
    for (const action of ['install', 'update', 'permission-expansion', 'external-execution'] as const) {
      const evaluation = evaluateSkillActivation({
        action,
        compatibility: 'compatible',
        approvalStatus: 'approved'
      });
      expect(evaluation.allowed, action).toBe(true);
      expect(evaluation.requiresApproval, action).toBe(true);
      expect(evaluation.reason).toContain('Approved');
    }
  });

  it('fails closed for rejected or pending approvals', () => {
    expect(
      evaluateSkillActivation({ action: 'install', approvalStatus: 'rejected' }).allowed
    ).toBe(false);
    expect(
      evaluateSkillActivation({ action: 'install', approvalStatus: 'pending' }).allowed
    ).toBe(false);
  });
});

describe('SkillActivationManager', () => {
  it('records a recommendation without activating anything', () => {
    const manager = makeManager();
    const result = manager.recommend({ skillId: 'test-driven-development', reason: 'tests' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.status).toBe('recommended');
    expect(result.record.action).toBe('activate');
    expect(result.record.activatedAt).toBeUndefined();
  });

  it('refuses to activate a recommendation directly', () => {
    const manager = makeManager();
    const recommended = manager.recommend({ skillId: 'test-driven-development' });
    if (!recommended.ok) throw new Error('recommendation failed');

    const result = manager.activate(recommended.record.id);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('invalid-transition');
    expect(manager.bySkill('test-driven-development')[0]?.status).toBe('recommended');
  });

  it('activates an explicitly requested plain activation', () => {
    const manager = makeManager();
    const requested = manager.requestActivation({
      skillId: 'test-driven-development',
      action: 'activate',
      compatibility: 'compatible',
      runtimeState: 'recognized'
    });
    if (!requested.ok) throw new Error('request failed');
    expect(requested.record.status).toBe('approved');

    const activated = manager.activate(requested.record.id);

    expect(activated.ok).toBe(true);
    if (!activated.ok) return;
    expect(activated.record.status).toBe('active');
    expect(activated.record.activatedAt).toBe('2026-11-06T00:00:00.000Z');
  });

  it('keeps high-impact actions pending until approved', () => {
    const manager = makeManager();
    const requested = manager.requestActivation({
      skillId: 'browser-testing-with-devtools',
      action: 'install',
      reason: 'needs the MCP skill'
    });
    if (!requested.ok) throw new Error('request failed');
    expect(requested.record.status).toBe('pending-approval');

    const early = manager.activate(requested.record.id);
    expect(early.ok).toBe(false);
    if (early.ok) return;
    expect(early.error.code).toBe('approval-required');

    const decided = manager.decide(requested.record.id, 'approved', {
      decidedBy: 'user',
      note: 'ok'
    });
    expect(decided.ok).toBe(true);
    if (!decided.ok) return;
    expect(decided.record.status).toBe('approved');
    expect(decided.record.decidedBy).toBe('user');
    expect(decided.record.decisionNote).toBe('ok');

    const activated = manager.activate(requested.record.id);
    expect(activated.ok).toBe(true);
    if (!activated.ok) return;
    expect(activated.record.status).toBe('active');
  });

  it('refuses activation after a rejection', () => {
    const manager = makeManager();
    const requested = manager.requestActivation({
      skillId: 'code-simplification',
      action: 'update'
    });
    if (!requested.ok) throw new Error('request failed');

    expect(manager.decide(requested.record.id, 'rejected').ok).toBe(true);

    const result = manager.activate(requested.record.id);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('rejected');
  });

  it('rejects decisions for records that are not pending', () => {
    const manager = makeManager();
    const requested = manager.requestActivation({
      skillId: 'idea-refine',
      action: 'activate'
    });
    if (!requested.ok) throw new Error('request failed');

    const result = manager.decide(requested.record.id, 'approved');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('invalid-transition');
  });

  it('disables an active skill and refuses to re-activate it directly', () => {
    const manager = makeManager();
    const requested = manager.requestActivation({ skillId: 'idea-refine', action: 'activate' });
    if (!requested.ok) throw new Error('request failed');
    expect(manager.activate(requested.record.id).ok).toBe(true);

    const disabled = manager.disable(requested.record.id);
    expect(disabled.ok).toBe(true);
    if (!disabled.ok) return;
    expect(disabled.record.status).toBe('disabled');
    expect(disabled.record.disabledAt).toBe('2026-11-06T00:00:00.000Z');

    const again = manager.activate(requested.record.id);
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.error.code).toBe('invalid-transition');

    const doubleDisable = manager.disable(requested.record.id);
    expect(doubleDisable.ok).toBe(false);
    if (doubleDisable.ok) return;
    expect(doubleDisable.error.code).toBe('not-active');
  });

  it('transitions an existing recommendation in place', () => {
    const manager = makeManager();
    const recommended = manager.recommend({ skillId: 'test-driven-development' });
    if (!recommended.ok) throw new Error('recommendation failed');

    const requested = manager.requestActivation({
      skillId: 'test-driven-development',
      action: 'install',
      fromRecommendationId: recommended.record.id
    });

    expect(requested.ok).toBe(true);
    if (!requested.ok) return;
    expect(requested.record.id).toBe(recommended.record.id);
    expect(requested.record.status).toBe('pending-approval');
    expect(manager.list()).toHaveLength(1);
  });

  it('validates the recommendation used for a transition', () => {
    const manager = makeManager();

    const missing = manager.requestActivation({
      skillId: 'idea-refine',
      action: 'activate',
      fromRecommendationId: 'act_missing'
    });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.code).toBe('not-found');

    const recommended = manager.recommend({ skillId: 'idea-refine' });
    if (!recommended.ok) throw new Error('recommendation failed');

    const mismatch = manager.requestActivation({
      skillId: 'other-skill',
      action: 'activate',
      fromRecommendationId: recommended.record.id
    });
    expect(mismatch.ok).toBe(false);
    if (mismatch.ok) return;
    expect(mismatch.error.code).toBe('invalid-transition');

    expect(
      manager.requestActivation({
        skillId: 'idea-refine',
        action: 'activate',
        fromRecommendationId: recommended.record.id
      }).ok
    ).toBe(true);

    const reuse = manager.requestActivation({
      skillId: 'idea-refine',
      action: 'activate',
      fromRecommendationId: recommended.record.id
    });
    expect(reuse.ok).toBe(false);
    if (reuse.ok) return;
    expect(reuse.error.code).toBe('invalid-transition');
  });

  it('refuses incompatible or unavailable requests without creating a record', () => {
    const manager = makeManager();

    const incompatible = manager.requestActivation({
      skillId: 'browser-testing-with-devtools',
      action: 'activate',
      compatibility: 'incompatible'
    });
    expect(incompatible.ok).toBe(false);
    if (incompatible.ok) return;
    expect(incompatible.error.code).toBe('incompatible');

    const unavailable = manager.requestActivation({
      skillId: 'idea-refine',
      action: 'activate',
      runtimeState: 'unavailable'
    });
    expect(unavailable.ok).toBe(false);
    if (unavailable.ok) return;
    expect(unavailable.error.code).toBe('unavailable');

    expect(manager.list()).toEqual([]);
  });

  it('returns copies so callers cannot mutate manager state', () => {
    const manager = makeManager();
    const recommended = manager.recommend({ skillId: 'idea-refine' });
    if (!recommended.ok) throw new Error('recommendation failed');

    recommended.record.status = 'active';
    recommended.record.skillId = 'tampered';

    expect(manager.get(recommended.record.id)?.status).toBe('recommended');
    expect(manager.get(recommended.record.id)?.skillId).toBe('idea-refine');
  });

  it('lists records deterministically and filters by skill', () => {
    const manager = makeManager();
    manager.recommend({ skillId: 'idea-refine' });
    manager.requestActivation({ skillId: 'test-driven-development', action: 'activate' });
    manager.recommend({ skillId: 'idea-refine' });

    expect(manager.list().map(record => record.id)).toEqual(['act_1', 'act_2', 'act_3']);
    expect(manager.bySkill('idea-refine').map(record => record.id)).toEqual(['act_1', 'act_3']);
    expect(manager.bySkill('missing-skill')).toEqual([]);
    expect(manager.get('missing')).toBeUndefined();
  });

  it('rolls a disabled skill back to active without touching its history', () => {
    const manager = makeManager();
    const requested = manager.requestActivation({
      skillId: 'idea-refine',
      action: 'activate',
      reason: 'chosen'
    });
    if (!requested.ok) throw new Error('request failed');
    const activated = manager.activate(requested.record.id);
    if (!activated.ok) throw new Error('activate failed');

    const disabled = manager.disable(requested.record.id);
    if (!disabled.ok) throw new Error('disable failed');
    expect(disabled.record.disabledAt).toBe('2026-11-06T00:00:00.000Z');

    const rolledBack = manager.rollback(requested.record.id);

    expect(rolledBack.ok).toBe(true);
    if (!rolledBack.ok) return;
    expect(rolledBack.record.status).toBe('active');
    expect(rolledBack.record.disabledAt).toBeUndefined();
    expect(rolledBack.record.rolledBackAt).toBe('2026-11-06T00:00:00.000Z');
    expect(rolledBack.record.activatedAt).toBe('2026-11-06T00:00:00.000Z');
    expect(rolledBack.record.reason).toBe('chosen');
  });

  it('refuses rollback for missing or non-disabled records', () => {
    const manager = makeManager();

    const missing = manager.rollback('act_missing');
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.code).toBe('not-found');

    const requested = manager.requestActivation({
      skillId: 'idea-refine',
      action: 'activate'
    });
    if (!requested.ok) throw new Error('request failed');

    const approved = manager.rollback(requested.record.id);
    expect(approved.ok).toBe(false);
    if (approved.ok) return;
    expect(approved.error.code).toBe('invalid-transition');

    expect(manager.activate(requested.record.id).ok).toBe(true);
    expect(manager.disable(requested.record.id).ok).toBe(true);
    expect(manager.rollback(requested.record.id).ok).toBe(true);

    const twice = manager.rollback(requested.record.id);
    expect(twice.ok).toBe(false);
    if (twice.ok) return;
    expect(twice.error.code).toBe('invalid-transition');
  });

  it('rolls back only the targeted record', () => {
    const manager = makeManager();
    const first = manager.requestActivation({ skillId: 'idea-refine', action: 'activate' });
    const second = manager.requestActivation({
      skillId: 'test-driven-development',
      action: 'activate'
    });
    if (!first.ok || !second.ok) throw new Error('request failed');

    manager.activate(first.record.id);
    manager.activate(second.record.id);
    manager.disable(first.record.id);
    manager.rollback(first.record.id);

    expect(manager.get(first.record.id)?.status).toBe('active');
    expect(manager.get(second.record.id)?.status).toBe('active');
  });

  it('runs the full recommend -> request -> approve -> activate -> disable flow', () => {
    const manager = makeManager();
    const recommended = manager.recommend({
      skillId: 'browser-testing-with-devtools',
      reason: 'browser debugging'
    });
    if (!recommended.ok) throw new Error('recommendation failed');

    const requested = manager.requestActivation({
      skillId: 'browser-testing-with-devtools',
      action: 'install',
      fromRecommendationId: recommended.record.id,
      compatibility: 'compatible'
    });
    if (!requested.ok) throw new Error('request failed');

    expect(manager.decide(requested.record.id, 'approved', { decidedBy: 'user' }).ok).toBe(true);
    expect(manager.activate(requested.record.id).ok).toBe(true);

    const active = manager.get(requested.record.id);
    expect(active?.status).toBe('active');
    expect(active?.decidedBy).toBe('user');

    expect(manager.disable(requested.record.id).ok).toBe(true);
    expect(manager.get(requested.record.id)?.status).toBe('disabled');
  });
});
