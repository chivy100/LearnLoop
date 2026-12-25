import test from 'node:test';
import assert from 'node:assert/strict';
import { isVnEligibleLocation } from '../../src/modules/market/providers/provider-contract.js';

test('a location is open to Vietnam only when it covers Vietnam or names no region at all', () => {
  for (const label of ['Worldwide', 'Anywhere in the World', 'Global', 'APAC, EMEA', 'Asia', 'Southeast Asia', 'Ho Chi Minh City', 'Vietnam', 'Remote', ' remote ', 'Fully remote', '100% Remote', 'Remote - Worldwide', 'USA, Europe, APAC']) {
    assert.equal(isVnEligibleLocation(label), true, label);
  }
});

test('remote work limited to another region is not labelled open to Vietnam', () => {
  for (const label of ['Remote - US', 'Remote, Germany', 'USA (Remote)', 'Remote within Europe', 'Western Asia (Middle East)', 'Central Asia', 'South Asia', 'East Asia', 'Berlin', '', null]) {
    assert.equal(isVnEligibleLocation(label), false, String(label));
  }
});
