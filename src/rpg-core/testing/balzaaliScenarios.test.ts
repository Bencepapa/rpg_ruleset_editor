import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRuleset } from '../engine/validator';
import {
  BALZAALI_SCENARIOS,
  getBalzaaliFixtureBundle,
  runScenario,
} from './balzaaliScenarios';

test('balzaali-fixture.json passes ruleset validator with zero errors', () => {
  const bundle = getBalzaaliFixtureBundle();
  const issues = validateRuleset(bundle);
  const errors = issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, JSON.stringify(errors));
});

for (const scenario of BALZAALI_SCENARIOS) {
  test(`Balzaali Scenario ${scenario.id} passes all core assertions`, () => {
    const result = runScenario(scenario.id);
    const failedAssertions = result.steps.flatMap((s) =>
      s.assertions.filter((a) => !a.passed).map((a) => `${s.label.en} -> ${a.label.en}: expected=${a.expected}, actual=${a.actual}`)
    );
    assert.equal(result.passed, true, failedAssertions.join('\n'));
  });
}
