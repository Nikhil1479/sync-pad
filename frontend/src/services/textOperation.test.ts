import { describe, expect, it } from '@jest/globals';
import {
  applyTextOperation,
  createTextOperation,
  TextOperation,
  transformTextOperations,
} from './textOperation';

const expectConverges = (
  source: string,
  first: TextOperation,
  second: TextOperation
) => {
  const [firstAfterSecond, secondAfterFirst] = transformTextOperations(first, second);
  expect(applyTextOperation(firstAfterSecond, applyTextOperation(second, source))).toBe(
    applyTextOperation(secondAfterFirst, applyTextOperation(first, source))
  );
};

describe('text operation transformation', () => {
  it('merges insertions at different positions', () => {
    expectConverges('abcd', [
      { retain: 1 },
      { insert: 'X' },
      { retain: 3 },
    ], [
      { retain: 3 },
      { insert: 'Y' },
      { retain: 1 },
    ]);
  });

  it('orders insertions at the same position consistently', () => {
    expectConverges('abcd', [
      { retain: 1 },
      { insert: 'X' },
      { retain: 3 },
    ], [
      { retain: 1 },
      { insert: 'Y' },
      { retain: 3 },
    ]);
  });

  it('does not delete the same characters twice for overlapping deletions', () => {
    expectConverges('abcdef', [
      { retain: 1 },
      { delete: 3 },
      { retain: 2 },
    ], [
      { retain: 3 },
      { delete: 2 },
      { retain: 1 },
    ]);
  });

  it('merges overlapping replacements consistently', () => {
    expectConverges('abcdef', [
      { retain: 1 },
      { delete: 2 },
      { insert: 'X' },
      { retain: 3 },
    ], [
      { retain: 2 },
      { delete: 2 },
      { insert: 'Y' },
      { retain: 2 },
    ]);
  });

  it('uses browser UTF-16 offsets for Unicode text', () => {
    expectConverges('a🙂bc', [
      { retain: 3 },
      { insert: 'X' },
      { retain: 2 },
    ], [
      { retain: 4 },
      { insert: 'Y' },
      { retain: 1 },
    ]);
  });

  it('keeps Unicode edit payloads on full code-point boundaries', () => {
    const operation = createTextOperation('a🙂bc', 'a😃bc');
    expect(operation).toEqual([
      { retain: 1 },
      { delete: 2 },
      { insert: '😃' },
      { retain: 2 },
    ]);
  });

  it('rebases buffered local edits through a remote edit', () => {
    const source = 'abc';
    const localOperations: TextOperation[] = [
      [{ retain: 1 }, { insert: 'X' }, { retain: 2 }],
      [{ retain: 3 }, { insert: 'Y' }, { retain: 1 }],
    ];
    const remoteOperation: TextOperation = [
      { retain: 2 },
      { insert: 'Z' },
      { retain: 1 },
    ];
    const localDocument = localOperations.reduce(
      (document, operation) => applyTextOperation(operation, document),
      source
    );

    let remoteAfterLocal = remoteOperation;
    const localAfterRemote = localOperations.map((operation) => {
      const [rebasedLocal, rebasedRemote] = transformTextOperations(
        operation,
        remoteAfterLocal
      );
      remoteAfterLocal = rebasedRemote;
      return rebasedLocal;
    });

    const clientDocument = applyTextOperation(remoteAfterLocal, localDocument);
    const serverDocument = localAfterRemote.reduce(
      (document, operation) => applyTextOperation(operation, document),
      applyTextOperation(remoteOperation, source)
    );
    expect(clientDocument).toBe(serverDocument);
  });
});
