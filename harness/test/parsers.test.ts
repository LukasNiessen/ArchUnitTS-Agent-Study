import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { combineTokens, parseClaude, parseCodex } from '../src/agents.ts';
import { ARCH_FAILURE_RE } from '../src/ci.ts';
import { shuffle, stripAnsi, tail } from '../src/util.ts';

const fx = (f: string) =>
	readFileSync(join(import.meta.dirname, 'fixtures', f), 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l));

test('parseClaude extracts session, tokens, served model, tool calls', () => {
	const m = parseClaude(fx('claude-session.jsonl'));
	assert.ok(m.sessionId);
	assert.deepEqual(m.servedModels, ['claude-haiku-5-5']);
	assert.equal(m.isError, false);
	assert.ok(m.tokens.output > 0);
	assert.ok(m.tokens.cacheRead > 0);
	assert.ok((m.toolCalls.Bash ?? 0) >= 1);
	assert.ok(m.filesTouched.some((f) => f.endsWith('src/add.js')));
	assert.equal(m.initInfo?.permissionMode, 'acceptEdits');
	assert.ok(m.reportedCostUsd! > 0);
});

test('parseCodex extracts thread id, cumulative usage minus cache, commands', () => {
	const m = parseCodex(fx('codex-session.jsonl'));
	assert.ok(m.sessionId);
	assert.equal(m.tokens.input, 158010 - 124416);
	assert.equal(m.tokens.cacheRead, 124416);
	assert.equal(m.tokens.output, 961);
	assert.ok(m.shellCommands.some((c) => c.includes('npm test')));
	assert.ok((m.toolCalls.command_execution ?? 0) >= 3);
});

test('combineTokens: Claude sums sessions, Codex takes the last cumulative value', () => {
	const c = parseClaude(fx('claude-session.jsonl'));
	const sum = combineTokens([c, c]);
	assert.equal(sum.output, c.tokens.output * 2);
	const x = parseCodex(fx('codex-session.jsonl'));
	const later = { ...x, tokens: { ...x.tokens, output: x.tokens.output + 44 } };
	assert.equal(combineTokens([x, later]).output, x.tokens.output + 44);
});

test('ARCH_FAILURE_RE recognises ArchUnitTS failure output', () => {
	assert.ok(ARCH_FAILURE_RE.test('Architecture rule failed with 1 violation:\n\n1. File dependency violation:'));
	assert.ok(!ARCH_FAILURE_RE.test('AssertionError: expected 1 to equal 2'));
});

test('utils', () => {
	assert.equal(stripAnsi('\u001b[31mred\u001b[0m'), 'red');
	assert.equal(tail('a\nb\nc', 2, 100), 'b\nc');
	assert.deepEqual(shuffle([1, 2, 3, 4], 1).sort(), [1, 2, 3, 4]);
	assert.deepEqual(shuffle([1, 2, 3, 4], 7), shuffle([1, 2, 3, 4], 7));
});
