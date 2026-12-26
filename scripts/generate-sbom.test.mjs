// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { isWeakCopyleft, requiresStrongCopyleft } from './generate-sbom.mjs';

test('requiresStrongCopyleft handles nested SPDX precedence and fails closed', () => {
  // Permissive disjunctive dual license passes.
  assert.equal(requiresStrongCopyleft('(BSD-3-Clause OR GPL-2.0)'), false);
  assert.equal(requiresStrongCopyleft('MIT OR Apache-2.0'), false);
  assert.equal(requiresStrongCopyleft('(MIT AND (Apache-2.0 OR ISC))'), false);

  // Nested conjunctive copyleft fails closed.
  assert.equal(requiresStrongCopyleft('((MIT OR Apache-2.0) AND GPL-2.0)'), true);
  assert.equal(requiresStrongCopyleft('GPL-2.0-only AND (MIT OR BSD-3-Clause)'), true);
  assert.equal(requiresStrongCopyleft('(GPL-2.0-or-later OR AGPL-3.0-only)'), true);

  // UNKNOWN, empty, and malformed expressions fail closed.
  assert.equal(requiresStrongCopyleft('UNKNOWN'), true);
  assert.equal(requiresStrongCopyleft(''), true);
  assert.equal(requiresStrongCopyleft('((MIT'), true);
  assert.equal(requiresStrongCopyleft('MIT AND'), true);

  // Weak copyleft (MPL-2.0) is flagged separately for disclosure, not strong copyleft.
  assert.equal(requiresStrongCopyleft('MPL-2.0'), false);
  assert.equal(isWeakCopyleft('MPL-2.0'), true);
  assert.equal(isWeakCopyleft('MIT'), false);
  assert.equal(isWeakCopyleft('UNKNOWN'), false);
});
