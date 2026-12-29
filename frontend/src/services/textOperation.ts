export type TextOperationComponent =
  | { retain: number }
  | { insert: string }
  | { delete: number };

export type TextOperation = TextOperationComponent[];

const previousCodePointStart = (value: string, end: number): number => {
  const lastUnit = value.charCodeAt(end - 1);
  const previousUnit = end > 1 ? value.charCodeAt(end - 2) : 0;
  return lastUnit >= 0xdc00 && lastUnit <= 0xdfff &&
    previousUnit >= 0xd800 && previousUnit <= 0xdbff
    ? end - 2
    : end - 1;
};

const normalize = (operation: TextOperation): TextOperation => {
  const result: TextOperation = [];

  operation.forEach((component) => {
    const previous = result[result.length - 1];
    if ('insert' in component) {
      if (!component.insert) {
        return;
      }
      if (previous && 'insert' in previous) {
        previous.insert += component.insert;
      } else {
        result.push({ insert: component.insert });
      }
    } else if ('retain' in component) {
      if (!component.retain) {
        return;
      }
      if (previous && 'retain' in previous) {
        previous.retain += component.retain;
      } else {
        result.push({ retain: component.retain });
      }
    } else if (component.delete) {
      if (previous && 'delete' in previous) {
        previous.delete += component.delete;
      } else {
        result.push({ delete: component.delete });
      }
    }
  });

  return result;
};

export const createTextOperation = (before: string, after: string): TextOperation => {
  if (before === after) {
    return [];
  }

  let prefix = 0;
  while (prefix < before.length && prefix < after.length) {
    const beforeCodePoint = before.codePointAt(prefix);
    if (beforeCodePoint !== after.codePointAt(prefix)) {
      break;
    }
    prefix += beforeCodePoint !== undefined && beforeCodePoint > 0xffff ? 2 : 1;
  }

  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > prefix && afterEnd > prefix) {
    const beforeStart = previousCodePointStart(before, beforeEnd);
    const afterStart = previousCodePointStart(after, afterEnd);
    if (before.codePointAt(beforeStart) !== after.codePointAt(afterStart)) {
      break;
    }
    beforeEnd = beforeStart;
    afterEnd = afterStart;
  }

  return normalize([
    ...(prefix ? [{ retain: prefix }] : []),
    ...(beforeEnd - prefix ? [{ delete: beforeEnd - prefix }] : []),
    ...(after.slice(prefix, afterEnd)
      ? [{ insert: after.slice(prefix, afterEnd) }]
      : []),
    ...(before.length - beforeEnd ? [{ retain: before.length - beforeEnd }] : []),
  ]);
};

export const applyTextOperation = (operation: TextOperation, source: string): string => {
  let offset = 0;
  let result = '';

  operation.forEach((component) => {
    if ('retain' in component) {
      result += source.slice(offset, offset + component.retain);
      offset += component.retain;
    } else if ('delete' in component) {
      offset += component.delete;
    } else {
      result += component.insert;
    }
  });

  if (offset !== source.length) {
    throw new Error('Text operation does not cover its source text');
  }

  return result;
};

export const transformTextOperations = (
  first: TextOperation,
  second: TextOperation
): [TextOperation, TextOperation] => {
  let firstIndex = 0;
  let secondIndex = 0;
  let firstRemaining = 0;
  let secondRemaining = 0;
  const firstPrime: TextOperation = [];
  const secondPrime: TextOperation = [];

  const nextLength = (operation: TextOperation, index: number): number => {
    const component = operation[index];
    if (!component) {
      return 0;
    }
    if ('insert' in component) {
      return component.insert.length;
    }
    return 'retain' in component ? component.retain : component.delete;
  };

  const pushRetain = (operation: TextOperation, amount: number) => {
    if (amount > 0) {
      operation.push({ retain: amount });
    }
  };

  const pushDelete = (operation: TextOperation, amount: number) => {
    if (amount > 0) {
      operation.push({ delete: amount });
    }
  };

  while (firstIndex < first.length || secondIndex < second.length) {
    const firstComponent = first[firstIndex];
    const secondComponent = second[secondIndex];

    if (firstComponent && 'insert' in firstComponent) {
      firstPrime.push({ insert: firstComponent.insert });
      pushRetain(secondPrime, firstComponent.insert.length);
      firstIndex += 1;
      continue;
    }

    if (secondComponent && 'insert' in secondComponent) {
      pushRetain(firstPrime, secondComponent.insert.length);
      secondPrime.push({ insert: secondComponent.insert });
      secondIndex += 1;
      continue;
    }

    if (!firstComponent || !secondComponent) {
      throw new Error('Text operations do not share the same source text');
    }

    if (firstRemaining === 0) {
      firstRemaining = nextLength(first, firstIndex);
    }
    if (secondRemaining === 0) {
      secondRemaining = nextLength(second, secondIndex);
    }

    const amount = Math.min(firstRemaining, secondRemaining);
    if (amount <= 0) {
      throw new Error('Invalid text operation component');
    }

    if ('retain' in firstComponent && 'retain' in secondComponent) {
      pushRetain(firstPrime, amount);
      pushRetain(secondPrime, amount);
    } else if ('delete' in firstComponent && 'retain' in secondComponent) {
      pushDelete(firstPrime, amount);
    } else if ('retain' in firstComponent && 'delete' in secondComponent) {
      pushDelete(secondPrime, amount);
    }

    firstRemaining -= amount;
    secondRemaining -= amount;
    if (firstRemaining === 0) {
      firstIndex += 1;
    }
    if (secondRemaining === 0) {
      secondIndex += 1;
    }
  }

  return [normalize(firstPrime), normalize(secondPrime)];
};

export const transformPosition = (position: number, operation: TextOperation): number => {
  let sourceOffset = 0;
  let targetOffset = 0;

  for (const component of operation) {
    if ('insert' in component) {
      targetOffset += component.insert.length;
      continue;
    }

    const length = 'retain' in component ? component.retain : component.delete;
    if (position <= sourceOffset + length) {
      return targetOffset + Math.min(position - sourceOffset, 'retain' in component ? length : 0);
    }

    sourceOffset += length;
    if ('retain' in component) {
      targetOffset += length;
    }
  }

  return targetOffset;
};
